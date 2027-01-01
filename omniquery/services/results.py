"""What a survey's answers say, question by question: the one place that counts and averages them.

A question's kind comes from the template, never from the stored answer: Frappe keeps value_numeric as 0
for an answer that is not a number. Only totals leave here. Written answers and places are counted, not
shown, and a choice the survey does not offer is counted under "other".

Callers check access first (api/results.py).
"""

import math
import statistics
from collections import Counter

import frappe
from frappe import _
from frappe.query_builder import functions as fn
from frappe.utils import cint, date_diff, flt, getdate
from frappe.utils.dateutils import get_dates_from_timegrain, get_period_ending

from omniquery.services.answer_comparisons import is_number_question
from omniquery.services.cascading_options import all_options, option_value
from omniquery.services.schema_compiler import in_display_order

RESPONSE, ITEM, TEMPLATE = "OmniQuery Response", "OmniQuery Response Item", "OmniQuery Template"
BARS = 6
# the longest stretch, in days, drawn with a bar for each day or month
LONGEST = {"Daily": 62, "Monthly": 1100}
NO_ANSWER = ("", "[]", "{}", "null")
YES_NO = {"True": "Yes", "False": "No", "true": "Yes", "false": "No"}


def question_kind(question: dict) -> str:
	"""Follows questionControl.js, the field app's own rule, for the kinds a result is worked out from."""
	field_type, variant = (str(question.get(key) or "").lower() for key in ("field_type", "control_variant"))
	if field_type in ("matrix", "dynamic grid") or variant == "matrix":
		return "table"
	if field_type in ("photo upload", "digital signature"):
		return "file"
	if variant == "switch" or field_type == "check":
		return "choice"
	if variant == "rating" or field_type.startswith("rating"):
		return "rating"
	if variant in ("range", "slider") or "range" in field_type:
		return "number"
	if all_options(question.get("options")):
		many = "multi" in str(question.get("field_category") or "").lower() or any(
			word in name for name in (field_type, variant) for word in ("multi", "checkbox")
		)
		return "choices" if many else "choice"
	if is_number_question(question):
		return "number"
	return "date" if field_type == "date" else "text"


def earlier_versions(survey: str) -> list[str]:
	"""The versions this one replaced, the newest first. A survey moved to another project starts afresh there."""
	found, version = [], frappe.db.get_value(TEMPLATE, survey, ["amended_from", "project"], as_dict=True)
	while version and version.amended_from and version.amended_from not in found:
		older = frappe.db.get_value(TEMPLATE, version.amended_from, ["name", "amended_from", "project"], as_dict=True)
		if not older or older.project != version.project:
			break
		found.append(older.name)
		version = older
	return found


def survey_results(template: str, schema: dict, status=None, from_date=None, to_date=None, earlier=None) -> dict:
	"""A draft is never an answer, and a rejected one counts only when asked for by its status.

	earlier is {survey: schema} of the versions to count along, the newest first.
	"""
	earlier = earlier or {}
	asking = {name: {q.get("question_code") for q in s.get("questions") or []} for name, s in {template: schema, **earlier}.items()}
	schema = _with_earlier(schema, earlier.values())
	period = _responses(list(asking), from_date, to_date)
	status_field = frappe.qb.DocType(RESPONSE).survey_status
	responses = period.where(status_field == status if status else status_field != "Rejected")
	questions = questions_in_order(schema)
	answers = _answers(responses, [q["question_code"] for q in questions])
	survey = frappe.qb.DocType(RESPONSE).survey_template
	given = dict(responses.select(survey, fn.Count("*")).groupby(survey).run())

	def result(question):
		code = question["question_code"]
		# a question added later was never put to the people interviewed before
		asked = sum(count for name, count in given.items() if code in asking[name])
		return {**_result(question, answers.get(code) or Counter()), "asked": asked}

	return {
		"responses": sum(given.values()),
		"by_status": _by_status(period),
		"over_time": _over_time(responses),
		"questions": [result(question) for question in questions],
	}


def _with_earlier(schema, earlier) -> dict:
	"""The newest wording, plus the sections, questions and choices that only an earlier version had."""
	sections = {s.get("section_code"): s for s in schema.get("sections") or []}
	questions = {q.get("question_code"): q for q in schema.get("questions") or []}
	for older in earlier:
		for section in older.get("sections") or []:
			sections.setdefault(section.get("section_code"), section)
		for question in older.get("questions") or []:
			newer = questions.setdefault(question.get("question_code"), question)
			if newer is not question and question.get("options"):
				before = choice_words(question) | newer.get("choices_before", {})
				questions[question["question_code"]] = {**newer, "choices_before": before}
	return {**schema, "sections": list(sections.values()), "questions": list(questions.values())}


def without_small_groups(results: dict, smallest: int) -> dict:
	"""The same results for people outside the team: nothing says what fewer than `smallest` people answered.

	A hidden count is None. What stays must not give a hidden count away, so with a small group go the answers
	nobody gave, the next smallest answer when the hidden ones could be worked out from the total, and the
	average. tests/test_shared_results.py tries every small tally against this.
	"""
	questions = [_without_small_groups(question, smallest) for question in results["questions"]]
	return {**results, "smallest_group": smallest, "questions": questions}


def _without_small_groups(question, smallest) -> dict:
	if smallest < 2:
		return question
	if 0 < question["answered"] < smallest:
		return {**{key: question[key] for key in ("code", "label", "section", "kind")}, "answered": None}
	# one person's own answer
	kept = {key: value for key, value in question.items() if key not in ("lowest", "highest", "earliest", "latest")}
	if not question.get("bars"):
		return kept
	bars = [dict(bar) for bar in question["bars"]]
	if question.get("other"):
		bars.append({"label": _("Other"), "count": kept.pop("other")})
	hidden = _to_hide([bar["count"] for bar in bars], smallest)
	if hidden:
		kept.pop("average", None)
		kept.pop("median", None)
	if hidden and question["kind"] == "number":
		# the numbers themselves came from people, so the hidden ones share a line
		rest = sum(bars[i]["count"] for i in hidden)
		bars = [bar for i, bar in enumerate(bars) if i not in hidden]
		return {**kept, "bars": [*bars, {"label": _("Other numbers"), "count": rest}] if bars else []}
	for i in hidden:
		bars[i]["count"] = None
	return {**kept, "bars": bars}


def _to_hide(counts, smallest) -> set[int]:
	if not any(0 < count < smallest for count in counts):
		return set()
	hidden = {i for i, count in enumerate(counts) if count < smallest}
	for next_smallest in sorted({count for count in counts if count >= smallest}):
		total = sum(counts[i] for i in hidden)
		# a total that only the largest small group everywhere can add up to names them all
		if len(hidden) > 1 and total >= smallest and total != len(hidden) * (smallest - 1):
			break
		# all of that size: which of them stayed would say something about the others
		hidden |= {i for i, count in enumerate(counts) if count == next_smallest}
	return hidden


def _responses(surveys, from_date, to_date):
	response = frappe.qb.DocType(RESPONSE)
	day = fn.Date(fn.Coalesce(response.captured_at_local, response.creation))
	query = frappe.qb.from_(response).where(
		response.survey_template.isin(surveys) & (response.survey_status != "Draft")
	)
	if from_date:
		query = query.where(day >= getdate(from_date))
	if to_date:
		query = query.where(day <= getdate(to_date))
	return query


def _by_status(responses) -> dict:
	status = frappe.qb.DocType(RESPONSE).survey_status
	return dict(responses.select(status, fn.Count("*")).groupby(status).run())


def _over_time(responses) -> dict:
	"""Answers per day, or per month or year once days would be too many to read. Empty ones count 0, so a gap shows."""
	response = frappe.qb.DocType(RESPONSE)
	day = fn.Date(fn.Coalesce(response.captured_at_local, response.creation))
	rows = responses.select(day, fn.Count("*")).groupby(day).orderby(day).run()
	if not rows:
		return {"timegrain": "Daily", "periods": []}
	first, last = rows[0][0], rows[-1][0]
	timegrain = next((grain for grain, days in LONGEST.items() if date_diff(last, first) < days), "Yearly")
	counts = Counter()
	for date, count in rows:
		counts[getdate(get_period_ending(date, timegrain))] += count
	ends = [getdate(end) for end in get_dates_from_timegrain(first, last, timegrain)]
	return {"timegrain": timegrain, "periods": [{"date": str(end), "count": counts[end]} for end in ends]}


def questions_in_order(schema) -> list[dict]:
	"""In the order they are asked, each with its section's title."""
	sections = in_display_order(schema.get("sections") or [])
	place = {s.get("section_code"): i for i, s in enumerate(sections)}
	titles = {s.get("section_code"): s.get("section_title") for s in sections}
	questions = [q for q in in_display_order(schema.get("questions") or []) if q.get("question_code")]
	questions.sort(key=lambda q: place.get(q.get("section_code"), len(place)))
	return [{**q, "section_title": titles.get(q.get("section_code")) or ""} for q in questions]


def _answers(responses, codes) -> dict[str, Counter]:
	"""{question_code: {(text, json): times given}}"""
	if not codes:
		return {}
	response, item = frappe.qb.DocType(RESPONSE), frappe.qb.DocType(ITEM)
	rows = (
		responses.join(item)
		.on((item.parent == response.name) & (item.parenttype == RESPONSE))
		.where(item.question_code.isin(codes))
		.select(item.question_code, item.value_text, item.value_json, item.value_numeric)
	).run()
	answers = {}
	for code, text, json, number in rows:
		text, json = (text or "").strip(), (json or "").strip()
		if json in NO_ANSWER:
			json = ""
		# an answer saved as a number alone, by an older app or an import
		if not text and not json and number:
			text = str(number)
		if text not in NO_ANSWER or json:
			answers.setdefault(code, Counter())[(text, json)] += 1
	return answers


def _result(question, given) -> dict:
	kind = question_kind(question)
	result = {
		"code": question["question_code"],
		"label": question.get("label") or question["question_code"],
		"section": question["section_title"],
		"kind": kind,
		"answered": sum(given.values()),
	}
	return {**result, **SUMMARIES[kind](question, given)} if given and kind in SUMMARIES else result


def _choice(question, given) -> dict:
	"""How many people gave each choice, in the order the survey offers them. One person counts once a choice."""
	counts, other = Counter(), 0
	offered = choice_words(question)
	offered |= {value: words for value, words in question.get("choices_before", {}).items() if value not in offered}
	for (text, json), times in given.items():
		values = {YES_NO.get(str(v), str(v)) for v in _listed(text, json)}
		known = values & offered.keys()
		for value in known:
			counts[value] += times
		other += times if values - known else 0
	return {
		"bars": [{"label": label, "count": counts[value]} for value, label in offered.items()],
		"other": other,
	}


def choice_words(question) -> dict:
	"""{value: words}. A choice from a shared Choice List is stored as its code, such as very_satisfied."""
	offered, options = {}, all_options(question.get("options"))
	words = all_options((question.get("options_translations") or {}).get("en"))
	for option, word in zip(options, words if len(words) == len(options) else options, strict=True):
		value = option_value(option)
		label = word.get("label") if isinstance(word, dict) else word if words else None
		offered.setdefault(YES_NO.get(str(value), str(value)), str(label or YES_NO.get(str(value), value)))
	return offered or {"Yes": "Yes", "No": "No"}


def _listed(text, json) -> list:
	value = frappe.parse_json(json) if json else text
	if isinstance(value, list):
		return [option_value(v) for v in value]
	return [option_value(value)]


def _number(question, given) -> dict:
	numbers = _numbers(given)
	if not numbers:
		return {}
	values = list(numbers.elements())
	return {**_summary(values), "bars": _groups(numbers, min(values), max(values))}


def _rating(question, given) -> dict:
	"""Every step of the scale, the ones nobody chose included. A half step counts with the star below it."""
	numbers = _numbers(given)
	if not numbers:
		return {}
	top = max(cint(question.get("rating_max")) or 5, int(max(numbers)))
	steps = Counter()
	for value, times in numbers.items():
		steps[int(value)] += times
	first = min(1, *steps)
	return {
		**_summary(list(numbers.elements())),
		"out_of": top,
		"bars": [{"label": str(s), "count": steps[s]} for s in range(first, top + 1)],
	}


def _numbers(given) -> Counter:
	numbers = Counter()
	for (text, _json), times in given.items():
		try:
			number = float(text)
		except ValueError:
			continue
		if math.isfinite(number):
			numbers[number] += times
	return numbers


def _summary(values) -> dict:
	return {
		"average": flt(statistics.fmean(values), 2),
		"median": flt(statistics.median(values), 2),
		"lowest": min(values),
		"highest": max(values),
	}


def _groups(numbers, low, high) -> list[dict]:
	"""Each value on its own when there are few, else equal ranges between round numbers."""
	if len(numbers) <= BARS:
		return [{"from": value, "to": value, "count": numbers[value]} for value in sorted(numbers)]
	step = _round_step((high - low) / BARS)
	start = low // step * step
	counts = Counter(int((value - start) // step) for value in numbers.elements())
	return [
		{
			"from": flt(start + i * step, 6),
			"to": flt(start + (i + 1) * step, 6),
			"below": 1,
			"count": counts[i],
		}
		for i in range(max(counts) + 1)
	]


def _round_step(size) -> float:
	power = 10.0 ** (len(str(int(size))) - 1) if size >= 1 else 10.0 ** -_zeros(size)
	return next(power * times for times in (1, 2, 5, 10) if power * times >= size)


def _zeros(size) -> int:
	places = 1
	while size * 10**places < 1:
		places += 1
	return places


def _date(question, given) -> dict:
	days = sorted(text[:10] for text, _json in given if text)
	return {"earliest": days[0], "latest": days[-1]} if days else {}


SUMMARIES = {"choice": _choice, "choices": _choice, "number": _number, "rating": _rating, "date": _date}
