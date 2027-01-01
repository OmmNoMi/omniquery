import csv
import io

import frappe
from frappe import _
from frappe.utils import cint, create_batch, getdate
from frappe.utils.csvutils import escape_formula_injection

from omniquery.permissions import EXPORT_PROJECT_ROLES, permitted_projects
from omniquery.services.answer_files import answer_file_name
from omniquery.services.location import located
from omniquery.services.results import choice_words, earlier_versions, questions_in_order

RESPONSE_FIELDS = [
	"name", "survey_template", "template_version", "survey_status", "surveyor", "captured_at_local",
	"synced_at", "gps_latitude", "gps_longitude", "gps_accuracy", "gps_status", "audio_recording",
]
HEADERS = [
	"Response ID", "Template", "Version", "Status", "Surveyor", "Local Time",
	"Sync Time", "Latitude", "Longitude", "GPS Accuracy", "GPS Status", "Audio Recording",
]
# blank unless gps_status is Captured: an empty Float column reads 0, which is a real place (#27)
GPS_FIELDS = ("gps_latitude", "gps_longitude", "gps_accuracy")
ITEM_FIELDS = ["parent", "question_code", "question_label", "value_text", "value_numeric", "value_json", "attachment_file"]
BATCH = 1000


@frappe.whitelist()
def export_flattened_responses(
	template_name=None, project=None, format="csv", status=None, from_date=None, to_date=None, with_earlier=0
):
	"""Responses flattened to one row each, one column per question, for the projects the user may export.

	status is one status or several with commas between them. The dates are the days services/results.py counts by.
	with_earlier adds the versions that the survey replaced.
	"""
	frappe.has_permission("OmniQuery Response", "export", throw=True)
	projects = permitted_projects(project, EXPORT_PROJECT_ROLES, _("Not permitted to export responses for this project"))
	filters = {} if projects is None else {"project": ["in", projects]}
	if template_name:
		filters["survey_template"] = ["in", [template_name, *(earlier_versions(template_name) if cint(with_earlier) else [])]]
	if status:
		filters["survey_status"] = ["in", status.split(",")]
	responses = frappe.get_list(
		"OmniQuery Response",
		filters=filters,
		fields=[*RESPONSE_FIELDS, "creation"],
		order_by="creation desc",
		limit=0,
	)
	responses = [r for r in responses if _within(r, from_date, to_date)]
	if not responses:
		return _empty_response(template_name, project, format)
	headers, rows = _flatten(responses)
	return {"headers": headers, "rows": rows} if format == "json" else _send_csv(headers, rows, template_name or project)


def _within(response, from_date, to_date) -> bool:
	day = getdate(response.captured_at_local or response.creation)
	return (not from_date or day >= getdate(from_date)) and (not to_date or day <= getdate(to_date))


def _flatten(responses):
	by_parent, (labels, words) = {}, _survey_wording(responses)
	for batch in create_batch(responses, BATCH):
		survey = {r.name: r.survey_template for r in batch}
		for item in _items(list(survey)):
			said = words.get((survey[item.parent], item.question_code), {})
			by_parent.setdefault(item.parent, {})[item.question_code] = _answer(item, said)
			labels.setdefault(item.question_code, item.question_label or item.question_code)
	asked = {code for answers in by_parent.values() for code in answers}
	codes = [code for code in labels if code in asked]
	headers = HEADERS + [f"{labels[code]} [{code}]" for code in codes]
	return headers, [_row(r, by_parent.get(r.name, {}), codes) for r in responses]


def _items(responses):
	filters = {"parent": ["in", responses], "parenttype": "OmniQuery Response"}
	return frappe.get_all("OmniQuery Response Item", filters=filters, fields=ITEM_FIELDS, order_by="idx asc")


def _survey_wording(responses) -> tuple[dict, dict]:
	"""{question code: its wording} in the order the surveys ask them, and {(survey, code): {choice: its words}}.

	An answer keeps only the codes, and one from a shared Choice List reads "very_satisfied"."""
	surveys = {r.survey_template for r in responses if r.survey_template}
	compiled = frappe.get_all(
		"OmniQuery Template",
		filters={"name": ["in", list(surveys)]},
		fields=["name", "amended_from", "compiled_schema_json"],
		order_by="creation desc",
	)
	labels, words = {}, {}
	for survey in compiled:
		newer = _newer_version(survey, compiled)
		for question in questions_in_order(frappe.parse_json(survey.compiled_schema_json) or {}):
			code = question["question_code"]
			labels.setdefault(code, question.get("label") or code)
			if question.get("options"):
				# one column holds the answers of every version, so a renamed choice reads the same in all of them
				words[survey.name, code] = choice_words(question) | words.get((newer, code), {})
	return labels, words


def _newer_version(survey, exported):
	"""The next exported version after this one; the ones between them may have no answers."""
	for later in reversed(exported):
		earlier = later.amended_from
		while earlier and earlier != survey.name and earlier not in {other.name for other in exported}:
			earlier = frappe.db.get_value("OmniQuery Template", earlier, "amended_from")
		if earlier == survey.name:
			return later.name


def _row(response, answers, codes):
	row = [_value(response, field) for field in RESPONSE_FIELDS]
	return row + [answers.get(code, "") for code in codes]


def _value(response, field):
	if field in GPS_FIELDS and not located(response):
		return ""
	return "" if response.get(field) is None else response.get(field)


def _answer(item, words):
	"""A list of choices reads as text. value_numeric is 0 for every answer that is not a number, so it comes last."""
	if item.value_text or not item.value_json:
		return words.get(item.value_text, item.value_text) or item.value_numeric or ""
	if answer_file_name(item.value_json):
		return frappe.utils.get_url(item.attachment_file) if item.attachment_file else _("Not received yet")
	value = frappe.parse_json(item.value_json)
	if isinstance(value, list) and not any(isinstance(v, (dict, list)) for v in value):
		return "; ".join(str(words.get(str(v), v)) for v in value)
	return item.value_json


def _send_csv(headers, rows, label):
	output = io.StringIO()
	writer = csv.writer(output, quoting=csv.QUOTE_MINIMAL)
	writer.writerows([escape_formula_injection(cell) for cell in row] for row in [headers, *rows])
	_set_download(f"OmniQuery_Responses_{label or 'export'}.csv", output.getvalue())


def _empty_response(template_name, project, format):
	if format == "json":
		return {"headers": [], "rows": []}
	_set_download(f"responses_{template_name or project or 'all'}.csv", "No records found")


def _set_download(filename, content):
	frappe.response["type"] = "download"
	frappe.response["display_content_as"] = "attachment"
	frappe.response["filename"] = filename
	frappe.response["filecontent"] = content.encode("utf-8-sig")
	frappe.response["content_type"] = "text/csv; charset=utf-8"
