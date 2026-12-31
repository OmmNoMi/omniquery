"""Choosing library questions while a survey is being written."""
import frappe
from frappe import _

from omniquery.api.card_details import KINDS, _kind
from omniquery.services.schema_compiler import choice_wording


@frappe.whitelist()
@frappe.validate_and_sanitize_search_inputs
def search_questions(
	doctype: str, txt: str, searchfield: str, start: int, page_len: int, filters: dict | None = None, as_dict: bool = False
):
	"""The published questions this survey may ask, found by their words, their choices or the kind of answer.

	`filters`: the survey's project and name, `already_asked` for questions to leave out, and `current` for
	the one a row asks now, which it may keep whatever happened to that question since.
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
	if filters.current:
		wanted = [wanted, "or", ["name", "=", filters.current]]
	if txt:
		found = [[field, "like", f"%{txt}%"] for field in ("label_en", "options_json", "question_code", "name")]
		kinds = [kind for kind, label in KINDS.items() if txt.casefold() in f"{label} {_(label)}".casefold()]
		if kinds:
			found.append(["field_category", "in", kinds])
		wanted = [wanted, "and", [part for one in found for part in ("or", one)][1:]]

	questions = frappe.get_list(
		doctype, filters=wanted, order_by="label_en asc, name asc", limit_start=start, limit=page_len,
		fields=["name", "label_en", "field_category", "control_variant", "temporal_granularity", "options_json", "options_set"],
	)
	if not as_dict:
		return [(q.name, q.label_en, _kind(q)) for q in questions]
	# the keys are the column headings of Frappe's picker
	return [
		{"name": q.name, "question": q.label_en, "kind_of_answer": _kind(q), "choices": ", ".join(choice_wording(q.options_json, q.options_set))}
		for q in questions
	]
