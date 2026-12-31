"""Choosing library questions while a survey is being written."""
import frappe
from frappe import _

from omniquery.api.card_details import KINDS, SHOWN_PLACES, _first_few, _kind, _language_names, _question_languages
from omniquery.services.schema_compiler import choice_wording
from omniquery.services.survey_codes import library_answer_type

# whose question it is, seen from the survey being written
BELONGS_TO = {"Platform": "Platform", "Workspace": "This workspace", "Project": "This project", "Survey": "This survey"}


@frappe.whitelist()
def get_picker_filters() -> dict:
	"""What the picker can be narrowed to, in the words its rows use."""
	return {
		name: [{"value": value, "label": _(label)} for value, label in words.items()]
		for name, words in (("kind", KINDS), ("scope", BELONGS_TO))
	}


@frappe.whitelist()
def get_question_for_row(question: str) -> dict:
	"""What a survey's row shows of a library question as soon as it is chosen, before the survey is saved."""
	doc = frappe.get_doc("OmniQuery Question", question)
	doc.check_permission("read")
	return {"label_en": doc.label_en, "field_type": library_answer_type(question)}


@frappe.whitelist()
@frappe.validate_and_sanitize_search_inputs
def search_questions(
	doctype: str, txt: str, searchfield: str, start: int, page_len: int, filters: dict | None = None, as_dict: bool = False
):
	"""The published questions this survey may ask, found by their words, their choices or the kind of answer.

	`filters`: the survey's project and name, `already_asked` for questions to leave out, and `current` for
	the one a row asks now, which it may keep whatever happened to that question since. `kind`, `scope` and
	`ready_in`, a language, are the picker's own filters.
	"""
	filters = frappe._dict(filters or {})
	workspace = frappe.db.get_value("OmniQuery Project", filters.project, "workspace") if filters.project else None
	open_to_survey = [["scope", "=", "Platform"]]
	for scope, field, value in (
		("Workspace", "workspace", workspace), ("Project", "project", filters.project), ("Survey", "survey_template", filters.survey),
	):
		if value:
			open_to_survey += ["or", [["scope", "=", scope], "and", [field, "=", value]]]
	wanted = [["status", "=", "Active"], "and", ["docstatus", "=", 1], "and", open_to_survey]
	asked = filters.already_asked
	if asked:
		wanted += ["and", ["name", "not in", asked[1] if asked[0] == "in" else asked]]
	if filters.kind:
		wanted += ["and", ["field_category", "=", filters.kind]]
	if filters.scope:
		wanted += ["and", ["scope", "=", filters.scope]]
	if filters.current:
		wanted = [wanted, "or", ["name", "=", filters.current]]
	if txt:
		found = [[field, "like", f"%{txt}%"] for field in ("label_en", "options_json", "question_code", "name")]
		lists = frappe.get_all("OmniQuery Option Item", {"label_text": ["like", f"%{txt}%"]}, pluck="parent", distinct=True, order_by=None)
		if lists:
			found.append(["options_set", "in", lists])
		kinds = [kind for kind, label in KINDS.items() if txt.casefold() in f"{label} {_(label)}".casefold()]
		if kinds:
			found.append(["field_category", "in", kinds])
		wanted = [wanted, "and", [part for one in found for part in ("or", one)][1:]]

	questions = frappe.get_list(
		doctype, filters=wanted, order_by="label_en asc, name asc",
		# whether a question is translated is only known once it is read
		**({"limit": 0} if filters.ready_in else {"limit_start": start, "limit": page_len}),
		fields=["name", "label_en", "scope", "field_category", "control_variant", "temporal_granularity", "options_json", "options_set", "validation_rules_json"],
	)
	languages = _question_languages(questions, with_choice_lists=True) if as_dict or filters.ready_in else {}
	if filters.ready_in:
		questions = [q for q in questions if filters.ready_in in languages[q.name][0]][start : start + page_len]
	if not as_dict:
		return [(q.name, q.label_en, _kind(q), _(BELONGS_TO[q.scope])) for q in questions]
	# the keys are the column headings of Frappe's picker
	names_of = _language_names({code for q in questions for code in languages[q.name][0]})
	return [
		{
			"name": q.name, "question": q.label_en, "kind_of_answer": _kind(q),
			"choices": ", ".join(choice_wording(q.options_json, q.options_set)),
			"belongs_to": _(BELONGS_TO[q.scope]),
			"translated_into": _first_few([names_of[code] for code in languages[q.name][0]], SHOWN_PLACES) or _("English only"),
		}
		for q in questions
	]
