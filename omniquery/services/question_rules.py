"""When a question is asked and which answers it takes, as a survey's author sets them.

The author fills in plain fields. The survey keeps them as the JSON the app reads: conditional_logic_json,
such as {"depends_on": "has_toilet", "equals": "Yes"}, and validation_rules_json, such as {"min": 0, "max": 20}.
A rule the plain fields cannot say (several answers, a comparison with another question) is written as JSON
under Advanced and left alone here.
"""

import json

import frappe
from frappe import _
from frappe.utils import cint, cstr

from omniquery.services.answer_comparisons import is_date_limit
from omniquery.services.cascading_options import all_options, option_value

CHOICE_TYPES = ("Single Choice (Radio)", "Single Choice (Dropdown)", "Multiple Choice (Checkbox)")
LIMITED_NUMBER_TYPES = ("Integer", "Decimal", "Currency (INR)", "Range (Slider)")
ASK_IF_FIELDS = ("ask_if_question", "ask_if_answer")
LIMIT_FIELDS = (
	"minimum", "maximum", "step", "unit", "allowed_dates", "earliest_date", "latest_date", "starts_with_today", "stands_alone"
)
LIMIT_KEYS = ("min", "max", "step", "unit", "default", "stands_alone")
SEVERAL_CHOICES = "Multiple Choice (Checkbox)"
ANY_DATE, UP_TO_TODAY, FROM_TODAY, BETWEEN = "Any Date", "Today or Earlier", "Today or Later", "Within These Dates"


def fill_in_question_rules(survey):
	"""Whichever was changed, the plain fields or the JSON, is copied into the other."""
	earlier = survey.get_doc_before_save()
	before = {row.name: row for row in earlier.questions} if earlier else {}
	codes = {(row.label_en or "").strip(): row.question_code for row in reversed(survey.questions or [])}
	codes.update({row.question_code: row.question_code for row in survey.questions or []})
	for row in survey.questions or []:
		# a question written in the same form has no code until now, so it is named by its words
		row.ask_if_question = codes.get(cstr(row.ask_if_question).strip(), row.ask_if_question)
		if _is_changed(row, before.get(row.name), ASK_IF_FIELDS):
			_write_ask_if(row)
		else:
			row.update(ask_if_fields(row))
		if _is_changed(row, before.get(row.name), LIMIT_FIELDS, ("field_type",)):
			_write_limits(row)
		else:
			row.update(limit_fields(row))


def ask_if_fields(row):
	logic = _json(row.conditional_logic_json)
	parent, answer = logic.get("depends_on") or logic.get("parent_question"), logic.get("equals")
	if answer is None and logic.get("operator") == "equals":
		answer = logic.get("value")
	if not parent or answer is None:
		return dict.fromkeys(ASK_IF_FIELDS)
	# the app compares as JavaScript writes them: true, not True
	return {"ask_if_question": parent, "ask_if_answer": cstr(answer).lower() if isinstance(answer, bool) else cstr(answer)}


def limit_fields(row):
	rules, fields = _json(row.validation_rules_json), dict.fromkeys(LIMIT_FIELDS)
	low, high = rules.get("min"), rules.get("max")
	if row.field_type in LIMITED_NUMBER_TYPES:
		fields.update(minimum=_text(low), maximum=_text(high), step=_text(rules.get("step")), unit=rules.get("unit"))
	elif row.field_type == SEVERAL_CHOICES and isinstance(rules.get("stands_alone"), str):
		fields["stands_alone"] = rules["stands_alone"]
	fields.update(allowed_dates=ANY_DATE, starts_with_today=0)
	if row.field_type == "Date":
		fields["starts_with_today"] = cint(rules.get("default") == "today")
		if (low, high) == (None, "today"):
			fields["allowed_dates"] = UP_TO_TODAY
		elif (low, high) == ("today", None):
			fields["allowed_dates"] = FROM_TODAY
		elif (low, high) != (None, None):
			dates = "today" not in (low, high) and all(limit is None or is_date_limit(limit) for limit in (low, high))
			# empty: a mix of today and a date can only be said under Advanced
			fields.update(allowed_dates=BETWEEN, earliest_date=low, latest_date=high) if dates else fields.update(allowed_dates="")
	return fields


def question_rule_problems(schema):
	"""What would leave an interviewer stuck in a compiled survey, one message for each question."""
	sections = {section.get("section_code"): i for i, section in enumerate(schema.get("sections") or [])}
	questions = schema.get("questions") or []
	place = {q.get("question_code"): (sections.get(q.get("section_code"), -1), i) for i, q in enumerate(questions)}
	by_code = {q.get("question_code"): q for q in questions}
	problems = (_choices_problem(q) or _stands_alone_problem(q) or _ask_if_problem(q, by_code, place) or _limits_problem(q) for q in questions)
	return [problem for problem in problems if problem]


def validate_question_rules(schema):
	problems = question_rule_problems(schema)
	if problems:
		frappe.throw("<br>".join(problems), title=_("Not Ready to Publish"))


def _choices_problem(question):
	if question.get("field_type") in CHOICE_TYPES and not question.get("options") and question.get("control_variant") != "Switch":
		return _("“{0}” has no choices to pick from.").format(_said(question))


def _stands_alone_problem(question):
	rules = question.get("validation_rules")
	alone = rules.get("stands_alone") if isinstance(rules, dict) else None
	offered = {cstr(option_value(option)) for option in all_options(question.get("options"))}
	for answer in [alone] if isinstance(alone, str) else alone or []:
		if offered and answer not in offered:
			return _("“{0}” has “{1}” standing alone, which is not one of its choices.").format(_said(question), frappe.utils.escape_html(answer))


def _ask_if_problem(question, by_code, place):
	logic = question.get("conditional_logic")
	parent_code = isinstance(logic, dict) and (logic.get("depends_on") or logic.get("parent_question"))
	if not parent_code:
		return None
	parent = by_code.get(parent_code)
	if not parent or parent is question:
		return _("“{0}” is asked only after an answer to {1}, which is not in this survey.").format(_said(question), parent_code)
	if place[parent_code] > place[question.get("question_code")]:
		return _("“{0}” is asked only after an answer to “{1}”, so it must come after it.").format(_said(question), _said(parent))
	wanted = logic.get("equals", logic.get("value"))
	wanted = logic.get("in") or logic.get("values") or ([] if wanted is None else [wanted])
	offered = {cstr(option_value(option)) for option in all_options(parent.get("options"))}
	missing = [cstr(answer) for answer in wanted if offered and cstr(answer) not in offered]
	if missing:
		return _("“{0}” is asked only if the answer to “{1}” is “{2}”, which is not one of its choices.").format(
			_said(question), _said(parent), missing[0])


def _limits_problem(question):
	rules = question.get("validation_rules")
	low, high = (rules.get("min"), rules.get("max")) if isinstance(rules, dict) else (None, None)
	if type(low) is type(high) is str and "today" in (low, high):
		return None
	if isinstance(low, int | float | str) and isinstance(high, int | float | str) and isinstance(low, str) == isinstance(high, str) and low > high:
		return _("“{0}” takes no answer: its lowest is above its highest.").format(_said(question))


def _write_ask_if(row):
	if row.ask_if_question and not cstr(row.ask_if_answer).strip():
		frappe.throw(_("Choose the answer that leads to “{0}”.").format(row.label_en))
	logic = {"depends_on": row.ask_if_question, "equals": row.ask_if_answer} if row.ask_if_question else None
	row.conditional_logic_json = json.dumps(logic, ensure_ascii=False) if logic else None
	row.ask_if_answer = row.ask_if_answer if logic else None


def _write_limits(row):
	rules = {key: value for key, value in _json(row.validation_rules_json).items() if key not in LIMIT_KEYS}
	if row.field_type in LIMITED_NUMBER_TYPES:
		rules.update(min=_number(row, "minimum"), max=_number(row, "maximum"), step=_number(row, "step"), unit=row.unit or None)
	elif row.field_type == SEVERAL_CHOICES:
		rules.update(stands_alone=row.get("stands_alone") or None)
	elif row.field_type == "Date":
		low, high = {
			UP_TO_TODAY: (None, "today"),
			FROM_TODAY: ("today", None),
			BETWEEN: (cstr(row.earliest_date) or None, cstr(row.latest_date) or None),
			ANY_DATE: (None, None),
		}.get(row.allowed_dates) or [_json(row.validation_rules_json).get(key) for key in ("min", "max")]
		rules.update(min=low, max=high, default="today" if row.starts_with_today else None)
	rules = {key: value for key, value in rules.items() if value is not None}
	row.validation_rules_json = json.dumps(rules, ensure_ascii=False) if rules else None
	row.update(limit_fields(row))


def _is_changed(row, earlier, fields, watched=()):
	if not earlier:
		return any(row.get(field) not in (None, "", 0, ANY_DATE) for field in fields)
	return any(cstr(row.get(field) or "") != cstr(earlier.get(field) or "") for field in (*fields, *watched))


def _number(row, field):
	text = cstr(row.get(field)).replace(",", "").strip()
	if not text:
		return None
	try:
		number = float(text)
	except ValueError:
		number = float("nan")
	if number - number:  # NaN or infinity
		frappe.throw(_("{0} of “{1}” must be a number.").format(_(row.meta.get_label(field)), row.label_en))
	return int(number) if number.is_integer() else number


def _json(text):
	try:
		value = json.loads(text) if isinstance(text, str) and text else text
	except ValueError:
		value = None  # saving refuses JSON that cannot be read, with its own message
	return value if isinstance(value, dict) else {}


def _text(value):
	return None if value is None else cstr(value)


def _said(question):
	label = question.get("label") or question.get("question_code") or ""
	return frappe.utils.escape_html(label if len(label) <= 80 else f"{label[:79]}…")
