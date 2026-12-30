import hashlib
import json

import frappe
from frappe.utils import cint

from omniquery.services.cascading_options import all_options
from omniquery.services.response_title import DEFAULT_RESPONSE_TITLE_FORMAT


def compile_template_schema(template_document):
	"""Compiles and hashes template schema into JSON fields."""
	schema_dictionary = build_schema_dictionary(template_document)
	schema_json = json.dumps(schema_dictionary, separators=(",", ":"), sort_keys=True)
	template_document.compiled_schema_json = schema_json
	template_document.schema_hash_sha256 = calculate_schema_hash(schema_json)
	return schema_dictionary


def calculate_schema_hash(schema_json):
	"""Calculates deterministic SHA-256 hash of compiled schema."""
	return hashlib.sha256(schema_json.encode("utf-8")).hexdigest()


def get_effective_template_languages(template_document):
	"""
	Returns the scoped languages for this template.
	Cascades: Template supported_languages -> Project supported_languages -> Default ['en', 'hi'].
	"""
	langs = []
	if getattr(template_document, "supported_languages", None):
		for row in template_document.supported_languages:
			if row.language and row.language not in [l["code"] for l in langs]:
				langs.append({
					"code": row.language,
					"label": row.language_name or row.language,
					"is_default": bool(row.is_default),
				})
	elif getattr(template_document, "project", None):
		proj_langs = frappe.get_all(
			"OmniQuery Supported Language",
			filters={"parent": template_document.project, "parenttype": "OmniQuery Project"},
			fields=["language", "language_name", "is_default"],
			order_by="idx asc",
		)
		for row in proj_langs:
			if row.language and row.language not in [l["code"] for l in langs]:
				langs.append({
					"code": row.language,
					"label": row.language_name or row.language,
					"is_default": bool(row.is_default),
				})

	if not langs:
		langs = [
			{"code": "en", "label": "English", "is_default": False},
			{"code": "hi", "label": "हिन्दी", "is_default": True},
		]

	default_code = next((l["code"] for l in langs if l.get("is_default")), langs[0]["code"])
	return langs, default_code


def load_template_translation_map(template_document, target_languages):
	"""
	Queries MariaDB tabTranslation for all texts in this template across target languages.
	Returns a nested map: translation_map[language][(source_text, context or None)] = translated_text.
	"""
	lang_codes = [l["code"] for l in target_languages if l["code"] != "en"]
	if not lang_codes:
		return {}

	contexts = [template_document.name or ""]
	for q in (template_document.questions or []):
		contexts += question_contexts(template_document.name, q.question_code, getattr(q, "question", None))
	contexts += [option_set_context(name) for name in option_sets_of(template_document)]
	contexts = [c for c in contexts if c]

	# Query Translation records matching contexts or global for these languages
	Translation = frappe.qb.DocType("Translation")
	query = (
		frappe.qb.from_(Translation)
		.select(Translation.language, Translation.source_text, Translation.translated_text, Translation.context)
		.where(Translation.language.isin(lang_codes))
		.where((Translation.context.isin(contexts)) | (Translation.context.isnull()) | (Translation.context == ""))
	)
	rows = query.run(as_dict=True) or []

	# a translation made for one question must not show in another that has none of its own
	tr_map = {}
	for r in rows:
		tr_map.setdefault(r.language, {})[(r.source_text, r.context or "")] = r.translated_text

	return tr_map


def option_set_context(option_set_name):
	"""Where an Option Set's own translations are kept, for every survey that offers it."""
	return f"Option Set: {option_set_name}"


def library_context(question_name):
	"""Where a library question's own translations are kept, for every survey that asks it."""
	return f"Question: {question_name}"


def survey_context(template_name, question_code):
	"""Where a survey keeps its translation of one question. Another survey may use the same code."""
	# as long as Translation.context holds
	return f"{template_name}: {question_code}"[:140]


def question_contexts(template_name, question_code, library_question=None):
	"""Where a question's translation is looked for: the survey's own wins over the library's."""
	own = [survey_context(template_name, question_code)] if question_code else []
	return own + ([library_context(library_question)] if library_question else [])


def option_sets_of(template_document):
	questions = [row.question for row in template_document.questions or [] if getattr(row, "question", None)]
	if not questions:
		return []
	return frappe.get_all(
		"OmniQuery Question", {"name": ["in", questions], "options_set": ["is", "set"]}, pluck="options_set", distinct=True
	)


def resolve_text_translation(text, contexts, lang, tr_map):
	"""Resolves translation for a text: checks each specific context in turn, then global context."""
	if not text or not lang or lang == "en":
		return text
	sub = tr_map.get(lang, {})
	for context in (*contexts, ""):
		if (text, context) in sub:
			return sub[(text, context)]
	return frappe._(text, lang=lang)


def build_schema_dictionary(template_document):
	"""Constructs canonical schema dictionary from template sections and questions."""
	supported_langs, default_lang = get_effective_template_languages(template_document)
	tr_map = load_template_translation_map(template_document, supported_langs)
	tmpl_name = template_document.name or template_document.title or ""

	return {
		"template_name": tmpl_name,
		"title": template_document.title,
		"project": template_document.project,
		"version": template_document.version or 1,
		"status": template_document.status,
		"amended_from": template_document.amended_from,
		"response_title_format": getattr(template_document, "response_title_format", None) or DEFAULT_RESPONSE_TITLE_FORMAT,
		"is_public_citizen_link": bool(template_document.is_public_citizen_link),
		"auto_advance": bool(getattr(template_document, "auto_advance", 1)),
		"presentation_mode": getattr(template_document, "presentation_mode", "Standard Section") or "Standard Section",
		"supported_languages": supported_langs,
		"default_language": default_lang,
		"sections": [format_section_dictionary(s, supported_langs, tr_map, tmpl_name) for s in (template_document.sections or [])],
		"questions": [format_question_dictionary(q, supported_langs, tr_map, tmpl_name) for q in (template_document.questions or [])],
	}


def in_display_order(rows):
	"""Rows in their Order (display_order), the row above breaking a tie (#169).

	A row with no Order, and a row repeating an Order 1 already used above it (a new row left at
	the default), stays after the row above it. inDisplayOrder in questionLayout.js is the same rule.
	"""
	rows = list(rows or [])
	places, place, first_used = [], 0, False
	for row in rows:
		order = cint(row.get("display_order"))
		if order > 1 or (order == 1 and not first_used):
			place = order
		first_used = first_used or order == 1
		places.append(place)
	return [row for _, row in sorted(zip(places, rows, strict=True), key=lambda pair: pair[0])]


def put_rows_in_display_order(document, fieldname):
	"""Puts a child table's rows in their Order and numbers them again, so Desk shows them as asked."""
	rows = document.get(fieldname)
	rows[:] = in_display_order(rows)
	for index, row in enumerate(rows, start=1):
		row.idx = index


def format_section_dictionary(section_row, supported_langs, tr_map, tmpl_name):
	"""Formats a section child row with field-level multi-lingual translation dictionaries."""
	title = section_row.section_title or ""
	description = section_row.description or ""

	title_translations = {}
	desc_translations = {}
	for l in supported_langs:
		code = l["code"]
		if code != "en":
			title_translations[code] = resolve_text_translation(title, [tmpl_name], code, tr_map)
			if description:
				desc_translations[code] = resolve_text_translation(description, [tmpl_name], code, tr_map)

	return {
		"section_code": section_row.section_code,
		"section_title": title,
		"section_title_translated": title_translations.get("hi", frappe._(title)),
		"section_title_translations": title_translations,
		"description": description,
		"description_translated": desc_translations.get("hi", frappe._(description) if description else ""),
		"description_translations": desc_translations,
		"display_order": section_row.display_order or section_row.idx,
	}


def format_question_dictionary(question_row, supported_langs, tr_map, tmpl_name):
	"""Formats a template question reference into dictionary and enriches metadata with field-level translations."""
	label = resolve_question_label(question_row)
	raw_options, wording = own_choices(question_row)
	q_code = question_row.question_code or ""

	contexts = question_contexts(tmpl_name, q_code, getattr(question_row, "question", None))
	label_translations = translate_label(label, [*contexts, tmpl_name], supported_langs, tr_map)
	options_translations = translate_choices(raw_options, wording, contexts, supported_langs, tr_map)

	# a blank row value leaves the master question's depends_on_field to fill it
	depends_on_field = getattr(question_row, "depends_on_field", None) or None
	question_dictionary = {
		"section_code": question_row.section_code,
		"question_code": q_code,
		"question": getattr(question_row, "question", None),
		"label": label,
		"label_en": label,
		"label_translated": label_translations.get("hi", frappe._(label)),
		"label_translations": label_translations,
		"field_type": getattr(question_row, "field_type", None) or "Text",
		"is_mandatory": bool(question_row.is_mandatory),
		"display_order": question_row.display_order or question_row.idx,
		"depends_on_field": depends_on_field,
		"options": raw_options,
		"options_translated": options_translations.get("hi") or translate_options(raw_options),
		"options_translations": options_translations,
		"conditional_logic": parse_json_value(getattr(question_row, "conditional_logic_json", None)),
		"validation_rules": translate_rule_message(parse_json_value(getattr(question_row, "validation_rules_json", None))),
		"audio_prompt": getattr(question_row, "audio_prompt", None),
		# the PWA titles a group of questions from these, never from a question_code (#14)
		"group_title": getattr(question_row, "group_title", None) or None,
		"group_code": getattr(question_row, "group_code", None) or None,
	}
	return enrich_question_metadata(question_row, question_dictionary, supported_langs, tr_map, contexts)


def translate_rule_message(rules):
	"""An answer comparison's message, translated as a label is (#159)."""
	if isinstance(rules, dict) and isinstance(rules.get("message"), str):
		rules["message_translated"] = frappe._(rules["message"])
	return rules


def translate_unit(rules, contexts, supported_langs, tr_map):
	"""What a number counts, such as litres, in the survey's languages."""
	if isinstance(rules, dict) and isinstance(rules.get("unit"), str) and rules["unit"]:
		rules["unit_translations"] = translate_label(rules["unit"], contexts, supported_langs, tr_map)


def translate_options(raw_options):
	"""Translates options list or options dict values."""
	if isinstance(raw_options, list):
		return [frappe._(str(opt)) for opt in raw_options]
	if isinstance(raw_options, dict):
		return {
			parent: [frappe._(str(opt)) for opt in opts] if isinstance(opts, list) else opts
			for parent, opts in raw_options.items()
		}
	return raw_options



def translate_label(label, contexts, supported_langs, tr_map):
	return {
		lang["code"]: resolve_text_translation(label, contexts, lang["code"], tr_map)
		for lang in supported_langs
		if lang["code"] != "en"
	}


def map_choices(options, change):
	"""The same choices, in the same groups, each changed by a function."""
	if isinstance(options, dict):
		return {parent: map_choices(group, change) for parent, group in options.items()}
	return [change(option) for option in options] if isinstance(options, list) else options


def translate_choices(options, wording, contexts, supported_langs, tr_map):
	"""{language: choices}, shaped as options is. wording is what an Option Set calls each code; where
	it differs from the code, English gets an entry too, so nobody is asked to pick a code."""
	if not options:
		return {}

	def said(option):
		return wording.get(option) or str(option)

	translations = {
		lang["code"]: map_choices(options, lambda option, code=lang["code"]: resolve_text_translation(said(option), contexts, code, tr_map))
		for lang in supported_langs
		if lang["code"] != "en"
	}
	if any(text != code for code, text in wording.items()):
		translations["en"] = map_choices(options, said)
	return translations


def refresh_translations(template_document):
	"""Puts the current translations into a compiled survey, leaving what it asks as it was published."""
	schema = json.loads(template_document.compiled_schema_json or "{}")
	if not schema.get("questions"):
		return
	langs, _default = get_effective_template_languages(template_document)
	tr_map = load_template_translation_map(template_document, langs)
	typed = {row.question_code for row in template_document.questions if row.options_json}
	for question in schema["questions"]:
		code = question["question_code"]
		contexts = question_contexts(template_document.name, code, question.get("question"))
		question["label_translations"] = translate_label(
			question["label"], [*contexts, template_document.name], langs, tr_map
		)
		translate_unit(question.get("validation_rules"), contexts, langs, tr_map)
		option_set = None if code in typed else question.get("options_set")
		question["options_translations"] = translate_choices(
			question.get("options"),
			option_set_wording(option_set) if option_set else compiled_wording(question),
			[*contexts, option_set_context(option_set)] if option_set else contexts,
			langs,
			tr_map,
		)
	serialized = json.dumps(schema, separators=(",", ":"), sort_keys=True)
	template_document.db_set({"compiled_schema_json": serialized, "schema_hash_sha256": calculate_schema_hash(serialized)})


def compiled_wording(question):
	"""{answer: wording} of a compiled question whose choices are read under another name than they are kept."""
	said = (question.get("options_translations") or {}).get("en")
	return dict(zip(all_options(question.get("options")), all_options(said), strict=True)) if isinstance(said, list) else {}


def option_set_wording(option_set_name):
	"""{code: wording} of an Option Set."""
	if not option_set_name:
		return {}
	rows = frappe.get_all("OmniQuery Option Item", {"parent": option_set_name, "parenttype": "OmniQuery Option Set"}, ["option_code", "label_text"])
	return {row.option_code: row.label_text or row.option_code for row in rows}


def enrich_question_metadata(question_row, question_dictionary, supported_langs, tr_map, contexts):
	"""Enriches question dictionary with control variants, ratings and option sets from master."""
	q_ref = getattr(question_row, "question", None)
	metadata = get_master_question_metadata(q_ref)
	options, wording = own_choices(metadata)
	own_rules = metadata.get("validation_rules_json")
	for field in ("options_json", "renamed_choices", "validation_rules_json"):
		metadata.pop(field, None)
	if not question_dictionary.get("validation_rules"):
		question_dictionary["validation_rules"] = translate_rule_message(parse_json_value(own_rules))
	merge_master_metadata(question_dictionary, metadata)
	resolve_question_options(question_dictionary, metadata, supported_langs, tr_map, contexts)
	if not question_dictionary.get("options") and options:
		question_dictionary["options"] = options
		question_dictionary["options_translations"] = translate_choices(options, wording, contexts, supported_langs, tr_map)
		question_dictionary["options_translated"] = question_dictionary["options_translations"].get("hi") or translate_options(options)
	translate_unit(question_dictionary.get("validation_rules"), contexts, supported_langs, tr_map)
	resolve_control_variant_and_toggle(question_row, question_dictionary, metadata)
	return question_dictionary


def get_master_question_metadata(q_ref):
	"""Fetches metadata fields from master question if linked."""
	if not q_ref:
		return {}
	fields = [
		"field_category", "control_variant", "rating_icon", "rating_max",
		"rating_step", "temporal_granularity", "geographic_granularity",
		"options_set", "allow_user_toggle", "depends_on_field", "group_title", "group_code",
		"options_json", "renamed_choices", "validation_rules_json"
	]
	return frappe.db.get_value("OmniQuery Question", q_ref, fields, as_dict=True) or {}


def merge_master_metadata(question_dict, metadata):
	"""Merges master metadata keys into question dict if not present."""
	for key, value in metadata.items():
		if value is not None and (key not in question_dict or question_dict[key] is None):
			question_dict[key] = value


def resolve_question_options(question_dict, metadata, supported_langs, tr_map, contexts):
	"""Populates options from option set if options list is empty."""
	if not question_dict.get("options") and metadata.get("options_set"):
		opts = resolve_option_set_items(metadata["options_set"])
		question_dict["options"] = opts
		question_dict["options_translations"] = translate_choices(
			opts,
			option_set_wording(metadata["options_set"]),
			[*contexts, option_set_context(metadata["options_set"])],
			supported_langs,
			tr_map,
		)
		question_dict["options_translated"] = question_dict["options_translations"].get("hi") or translate_options(opts)


def resolve_control_variant_and_toggle(question_row, question_dict, metadata):
	"""Determines effective control variant and user toggle flag."""
	t_var = getattr(question_row, "control_variant", None)
	m_var = metadata.get("control_variant")
	variant = t_var if t_var and t_var != "Auto" else (m_var or "Auto")
	question_dict["control_variant"] = variant
	t_tog = getattr(question_row, "allow_user_toggle", None)
	m_tog = metadata.get("allow_user_toggle")
	explicit_toggle = bool(t_tog if t_tog is not None else m_tog)
	question_dict["allow_user_toggle"] = explicit_toggle or (variant == "Auto")


def resolve_option_set_items(option_set_name):
	"""Resolves ordered option values from an OmniQuery Option Set."""
	items = frappe.get_all(
		"OmniQuery Option Item",
		filters={"parent": option_set_name, "parenttype": "OmniQuery Option Set", "parentfield": "options"},
		fields=["option_code", "parent_option", "display_order"],
		order_by="idx asc",
	)
	# an Option Set saved before #169 keeps its rows in the order they were added
	items = in_display_order(items)
	has_parent = any(bool(item.get("parent_option")) for item in items)
	if has_parent:
		options_by_parent = {}
		# the Option Set refuses a mix, so every item here has a parent option
		for item in items:
			options_by_parent.setdefault(item.parent_option, []).append(item.option_code)
		return options_by_parent
	return [item.option_code for item in items]


def resolve_question_label(question_row):
	"""Resolves effective label prioritizing custom override then master label."""
	if getattr(question_row, "custom_label_override", None):
		return question_row.custom_label_override
	if getattr(question_row, "label_en", None):
		return question_row.label_en
	if getattr(question_row, "question", None):
		return frappe.db.get_value("OmniQuery Question", question_row.question, "label_en")
	return question_row.question_code


def parse_json_value(raw_value):
	"""Safely parses JSON string or returns raw value."""
	if not raw_value:
		return None
	return json.loads(raw_value) if isinstance(raw_value, str) else raw_value


def parse_choices(raw_value):
	"""A question's own choices: typed one per line, or the JSON kept by surveys made before that."""
	if not isinstance(raw_value, str):
		return raw_value or None
	try:
		kept = json.loads(raw_value)
	except ValueError:
		kept = None
	if isinstance(kept, list | dict):
		return kept
	return list(dict.fromkeys(line.strip() for line in raw_value.splitlines() if line.strip())) or None


def own_choices(row):
	"""The answers a question's own choices are kept under, and {answer: wording}.

	Both are the same until a new version calls a choice something else: its answer then stays."""
	options = parse_choices(row.get("options_json"))
	kept = parse_json_value(row.get("renamed_choices"))
	if not kept or not isinstance(options, list) or not all(isinstance(option, str) for option in options):
		return options, {}
	wording = {kept.get(words, words): words for words in options}
	return list(wording), wording


def choice_wording(raw_choices, option_set_name):
	"""What a question's choices say, once each: its own, else its Option Set's."""
	choices = parse_choices(raw_choices)
	if not choices:
		wording = option_set_wording(option_set_name)
		return [wording.get(code, code) for code in dict.fromkeys(all_options(resolve_option_set_items(option_set_name)))] if wording else []
	return list(dict.fromkeys(option.get("label") if isinstance(option, dict) else option for option in all_options(choices)))
