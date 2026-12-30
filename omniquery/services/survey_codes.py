"""Codes people never have to type: a section, question or option gets one from its own words.

A code is given once and then kept, because answers, rules and translations are stored under it.
"""

import re

import frappe
from frappe import _

from omniquery.services.question_rules import fill_in_question_rules
from omniquery.services.renamed_choices import settle_renamed_choices
from omniquery.services.schema_compiler import parse_choices

MAX_LENGTH = 40
# the answer type of a library question, by its control, else by its kind of answer
LIBRARY_CONTROL_TYPES = {"Slider": "Range (Slider)", "Currency": "Currency (INR)", "Rating": "Rating (1-5)"}
LIBRARY_ANSWER_TYPES = {
	"Choice (Single)": "Single Choice (Radio)",
	"Choice (Multi)": "Multiple Choice (Checkbox)",
	"Numerical": "Decimal",
	"Temporal": "Date",
	"Geographic": "GPS Location",
}


def fill_in_survey_codes(survey):
	"""Every section and question has a code, and every question is in a section."""
	_fill_in_section_codes(survey)
	_put_questions_in_sections(survey)
	_fill_in_question_codes(survey)
	for row in survey.questions or []:
		row.options_json = one_choice_per_line(row.options_json)
	settle_renamed_choices(survey.questions or [])
	fill_in_question_rules(survey)


def fill_in_option_codes(option_set):
	"""The answer stored for an option is its wording, unless a code was given."""
	for row in option_set.options or []:
		row.option_code = (row.option_code or row.label_text or "").strip()


def one_choice_per_line(choices):
	"""A plain list written as JSON becomes what people type; a list with labels or conditions is kept."""
	parsed = parse_choices(choices)
	if isinstance(choices, str) and isinstance(parsed, list) and all(isinstance(choice, str) for choice in parsed):
		lines = "\n".join(parsed)
		if parse_choices(lines) == parsed:
			return lines
	return choices


def _fill_in_section_codes(survey):
	if survey.questions and not survey.sections:
		survey.append("sections", {"section_title": _("Questions")})
	taken = {row.section_code for row in survey.sections or [] if row.section_code}
	for row in survey.sections or []:
		if not row.section_code:
			row.section_code = _free_code(_code_from(row.section_title) or "section", taken.__contains__)
			taken.add(row.section_code)


def _put_questions_in_sections(survey):
	codes = {row.section_code for row in survey.sections or []}
	# a section written in the same form has no code until now, so a question names it by its title
	by_title = {(row.section_title or "").strip(): row.section_code for row in reversed(survey.sections or [])}
	current = survey.sections[0].section_code if survey.sections else None
	for row in survey.questions or []:
		if row.section_code not in codes:
			row.section_code = by_title.get((row.section_code or "").strip()) or row.section_code or current
		current = row.section_code


def _fill_in_question_codes(survey):
	taken = {row.question_code for row in survey.questions or [] if row.question_code}
	for row in survey.questions or []:
		if row.question and not (row.question_code and row.label_en):
			code, label = frappe.db.get_value("OmniQuery Question", row.question, ["question_code", "label_en"]) or (None, None)
			row.question_code, row.label_en = row.question_code or code, row.label_en or label
		if row.question and row.field_type in (None, "", "Text"):
			row.field_type = _library_answer_type(row.question)
		if not row.question_code:
			words = _code_from(row.label_en or row.custom_label_override) or "question"
			row.question_code = _free_code(words, lambda code: code in taken or _in_use(code))
		taken.add(row.question_code)


def _library_answer_type(question):
	kind, control, dates = frappe.db.get_value(
		"OmniQuery Question", question, ["field_category", "control_variant", "temporal_granularity"]) or (None, None, None)
	if kind == "Temporal" and dates == "Time":
		return "Time"
	return (kind == "Numerical" and LIBRARY_CONTROL_TYPES.get(control)) or LIBRARY_ANSWER_TYPES.get(kind, "Text")


def _in_use(code):
	# translations are kept by question code, and a library question is linked by it, so an automatic
	# code must not meet either
	return bool(
		frappe.db.exists("OmniQuery Question", {"question_code": code})
		or frappe.db.exists("OmniQuery Template Question Reference", {"question_code": code})
	)


def _code_from(text):
	"""Lower-case letters, digits and underscores; empty for words in another script."""
	code = re.sub(r"[^a-z0-9]+", "_", (text or "").lower()).strip("_")
	return code[:MAX_LENGTH].strip("_")


def _free_code(base, is_taken):
	code, number = base, 1
	while is_taken(code):
		number += 1
		code = f"{base}_{number}"
	return code
