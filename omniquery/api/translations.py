"""Translating a library question or an option set where it is kept, for every survey that uses it.

A survey's own translations are in omniquery.api.survey: they win over these.
"""

from collections import Counter

import frappe
from babel import Locale
from frappe import _

from omniquery.services.schema_compiler import choice_wording, library_context, option_set_context, refresh_translations


@frappe.whitelist()
def get_languages():
	"""Every language, those of the person's projects first: translating starts with the first.

	Not only the enabled ones: those are the languages of the app's own screens, not of the surveys.
	"""
	projects = frappe.get_list("OmniQuery Project", pluck="name")
	rows = {"parenttype": "OmniQuery Project", "parent": ["in", projects or [""]], "language": ["!=", "en"]}
	used = Counter(frappe.get_all("OmniQuery Supported Language", rows, pluck="language")) or Counter(["hi"])
	languages = frappe.get_all("Language", {"name": ["!=", "en"]}, ["name as code", "language_name as label"], order_by="language_name")
	return sorted(languages, key=lambda language: -used[language.code])


# What people also call a language that Babel's English list knows under one name only
OTHER_NAMES = {"bn": "Bengali", "fa": "Farsi", "my": "Myanmar", "or": "Oriya"}


@frappe.whitelist()
@frappe.validate_and_sanitize_search_inputs
def search_languages(doctype: str, txt: str, searchfield: str, start: int, page_len: int, filters: dict | None = None):
	"""The Link search for a survey's language: Frappe's own offers only the languages of the app's
	screens, and knows Hindi only as हिन्दी."""
	english, added = Locale("en").languages, (filters or {}).get("already_added") or []

	def names(code):
		return ", ".join(filter(None, [english.get(code.replace("-", "_")), OTHER_NAMES.get(code)]))

	rows = [
		(language.code, language.label, names(language.code))
		for language in [frappe._dict(code="en", label="English"), *get_languages()]
		if language.code not in added
	]
	found = [row for row in rows if txt.casefold() in " ".join(map(str, row)).casefold()]
	return found[start : start + page_len]


@frappe.whitelist()
def get_translation_progress(template_name: str) -> list[dict]:
	"""For each language the survey is asked in, how many of its texts people would still read in English."""
	from omniquery.api.survey import get_available_languages, get_translations

	progress = []
	for language in get_available_languages(template_name):
		if language["code"] == "en":
			continue
		wording = get_translations(template_name, language["code"])
		texts = _survey_texts(wording)
		missing = sum(not translated and source not in wording["shared_translations"] for source, translated in texts)
		progress.append({"code": language["code"], "label": language["label"], "missing": missing, "total": len(texts)})
	return progress


def _survey_texts(wording) -> list[tuple]:
	"""Every text of a survey with its own translation, as the Translate window counts them (omniquery_translate.js)."""
	texts = []
	for section in wording["sections"]:
		texts += [(section["title"], section["translated_title"]), (section["description"], section["translated_description"])]
	for question in wording["questions"]:
		texts.append((question["label"], question["translated_label"]))
		texts += zip(map(str, question["options"]), question["translated_options"], strict=True)
		texts.append((question["unit"], question["translated_unit"]))
	return [(source, translated) for source, translated in texts if source]


@frappe.whitelist()
def get_wording(doctype: str, name: str, language: str):
	"""Every text of the record with its translation, in the order people read them."""
	texts, context = _wording_of(_record(doctype, name))
	own, shared = _translations(texts, language, context), _translations(texts, language, None)
	return {
		"texts": [
			{"source_text": text, "translated_text": own.get(text) or "", "shared_text": shared.get(text) or ""}
			for text in texts
		],
		"surveys": len(_surveys_using(doctype, name)),
	}


@frappe.whitelist(methods=["POST"])
def save_wording(doctype: str, name: str, language: str, translations: dict | str):
	"""Keeps {text: translation}; an empty translation is removed."""
	texts, context = _wording_of(_record(doctype, name))
	translations = frappe.parse_json(translations)
	if language == "en" or not frappe.db.exists("Language", language):
		frappe.throw(_("Choose a language to translate into."))
	if not set(translations) <= set(texts):
		frappe.throw(_("This text is not part of the record, so it cannot be translated here."))

	for text, translated in translations.items():
		_keep_translation(text, (translated or "").strip(), language, context)
	frappe.cache.hdel("user_translations", language)

	return {"surveys": len(refresh_surveys_using(doctype, name))}


def _record(doctype, name):
	if doctype not in ("OmniQuery Question", "OmniQuery Option Set"):
		frappe.throw(_("Only questions and option sets are translated here."))
	doc = frappe.get_doc(doctype, name)
	doc.check_permission("write")
	return doc


def _wording_of(doc):
	"""The record's texts, once each, and the context their translations are kept under."""
	if doc.doctype == "OmniQuery Option Set":
		texts, context = [row.label_text or row.option_code for row in doc.options], option_set_context(doc.name)
	else:
		# an option set's words are translated on the option set
		unit = (frappe.parse_json(doc.validation_rules_json) or {}).get("unit")
		texts, context = [doc.label_en, *choice_wording(doc.options_json, None), unit], library_context(doc.name)
	return list(dict.fromkeys(str(text) for text in texts if text not in (None, ""))), context


def _translations(texts, language, context):
	rows = frappe.get_all(
		"Translation",
		{"language": language, "source_text": ["in", texts or [""]], "context": context or ["is", "not set"]},
		["source_text", "translated_text"],
	)
	return {row.source_text: row.translated_text for row in rows}


def carry_translations(contexts: dict):
	"""Gives a copy the translations of its original: {original's context: copy's context}."""
	rows = frappe.get_all(
		"Translation", {"context": ["in", list(contexts) or [""]]}, ["language", "source_text", "translated_text", "context"]
	)
	for row in rows:
		_keep_translation(row.source_text, row.translated_text, row.language, contexts[row.context])


def carry_wording(context, renamed: dict):
	"""Text that now reads otherwise keeps its translation: {earlier words: new words}. One made for the new words stays."""
	rows = frappe.get_all(
		"Translation",
		{"context": context, "source_text": ["in", [*renamed, *renamed.values()] or [""]]},
		["language", "source_text", "translated_text"],
	)
	made = {(row.language, row.source_text) for row in rows}
	for row in rows:
		words = renamed.get(row.source_text)
		if words and (row.language, words) not in made:
			_keep_translation(words, row.translated_text, row.language, context)


def refresh_surveys_using(doctype, name):
	"""Shows a shared question's or choice list's words as they are now in every survey that asks it."""
	surveys = _surveys_using(doctype, name)
	for survey in surveys:
		refresh_translations(frappe.get_doc("OmniQuery Template", survey))
	return surveys


def _keep_translation(text, translated, language, context):
	key = {"language": language, "source_text": text, "context": context}
	existing = frappe.db.get_value("Translation", key)
	if not translated:
		if existing:
			frappe.delete_doc("Translation", existing, ignore_permissions=True)
		return
	doc = frappe.get_doc("Translation", existing) if existing else frappe.new_doc("Translation", **key)
	doc.translated_text = translated
	doc.save(ignore_permissions=True)


def _surveys_using(doctype, name):
	questions = [name] if doctype == "OmniQuery Question" else frappe.get_all("OmniQuery Question", {"options_set": name}, pluck="name")
	if not questions:
		return []
	return frappe.get_all(
		"OmniQuery Template Question Reference",
		{"question": ["in", questions], "parenttype": "OmniQuery Template", "docstatus": ["<", 2]},
		pluck="parent",
		distinct=True,
	)
