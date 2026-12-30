"""A survey's author sets limits and "ask only if" in plain fields; the app reads them as JSON."""

import json

import frappe
from frappe.tests.utils import FrappeTestCase

from omniquery.patches.v1_0.plain_question_rules import execute as fill_plain_fields
from omniquery.services.question_rules import LIMITED_NUMBER_TYPES, limit_fields, question_rule_problems
from omniquery.tests import test_survey_writing

TOILET = {"label_en": "Test Writing toilet", "field_type": "Single Choice (Radio)", "options_json": "Yes\nNo"}


class TestQuestionRules(FrappeTestCase):
	_delete_test_docs, _survey, _question, _workspace, _schema = (
		getattr(test_survey_writing.TestSurveyWriting, name)
		for name in ("_delete_test_docs", "_survey", "_question", "_workspace", "_schema"))

	def setUp(self):
		test_survey_writing.TestSurveyWriting.setUp(self)

	def tearDown(self):
		test_survey_writing.TestSurveyWriting.tearDown(self)

	def _saved(self, *questions):
		return self._survey([{"is_mandatory": 0, **question} for question in questions]).insert()

	def _rules(self, survey, index=0):
		return json.loads(survey.questions[index].validation_rules_json or "null")

	# --- limits

	def test_limits_reach_the_app_as_numbers(self):
		for field_type in LIMITED_NUMBER_TYPES:
			with self.subTest(field_type=field_type):
				survey = self._saved({"label_en": "Test Writing n", "field_type": field_type, "minimum": "0", "maximum": "1,000.5"})
				self.assertEqual(self._schema(survey)["questions"][0]["validation_rules"], {"min": 0, "max": 1000.5})

	def test_a_limit_must_be_a_number(self):
		for text in ("ten", "nan", "inf"):
			with self.subTest(text=text), self.assertRaises(frappe.ValidationError):
				self._saved({"label_en": "Test Writing n", "field_type": "Integer", "maximum": text})

	def test_dates_allowed(self):
		for allowed, rules in (
			({"allowed_dates": "Today or Earlier", "starts_with_today": 1}, {"max": "today", "default": "today"}),
			({"allowed_dates": "Today or Later"}, {"min": "today"}),
			({"allowed_dates": "Within These Dates", "earliest_date": "2026-04-01"}, {"min": "2026-04-01"}),
			({"allowed_dates": "Any Date"}, None),
		):
			with self.subTest(allowed=allowed):
				survey = self._saved({"label_en": "Test Writing d", "field_type": "Date", **allowed})
				self.assertEqual(self._rules(survey), rules)
				survey.reload()
				survey.save()
				self.assertEqual(self._rules(survey), rules)

	def test_a_choice_that_stands_alone(self):
		animals = {"label_en": "Test Writing animals", "field_type": "Multiple Choice (Checkbox)", "options_json": "Cow\nNone"}
		survey = self._saved({**animals, "stands_alone": "None"})
		schema = self._schema(survey)
		self.assertEqual(schema["questions"][0]["validation_rules"], {"stands_alone": "None"})
		self.assertEqual(question_rule_problems(schema), [])
		survey.questions[0].options_json = "Cow\nGoat"
		survey.save()
		self.assertIn("not one of its choices", question_rule_problems(self._schema(survey))[0])
		survey.questions[0].field_type = "Text"
		survey.save()
		self.assertEqual((self._rules(survey), survey.questions[0].stands_alone), (None, None))

	def test_a_rule_only_json_can_say_is_kept(self):
		rules = {"compare_to": "income", "operator": "lte", "message": "Too much", "min": 1}
		survey = self._saved({"label_en": "Test Writing n", "field_type": "Integer", "validation_rules_json": json.dumps(rules)})
		self.assertEqual((self._rules(survey), survey.questions[0].minimum), (rules, "1"))
		survey.questions[0].minimum, survey.questions[0].maximum = None, "9"
		survey.save()
		self.assertEqual(self._rules(survey), {"compare_to": "income", "operator": "lte", "message": "Too much", "max": 9})

	def test_a_mix_of_today_and_a_date_survives_another_change(self):
		survey = self._saved({"label_en": "Test Writing d", "field_type": "Date", "validation_rules_json": '{"min": "2026-04-01", "max": "today"}'})
		self.assertFalse(survey.questions[0].allowed_dates)
		survey.questions[0].starts_with_today = 1
		survey.save()
		self.assertEqual(self._rules(survey), {"min": "2026-04-01", "max": "today", "default": "today"})

	def test_limits_go_when_the_answer_type_changes(self):
		survey = self._saved({"label_en": "Test Writing n", "field_type": "Integer", "minimum": "2"})
		survey.questions[0].field_type = "Text"
		survey.save()
		self.assertEqual((self._rules(survey), survey.questions[0].minimum), (None, None))

	def test_editing_the_json_shows_in_the_plain_fields(self):
		survey = self._saved({"label_en": "Test Writing n", "field_type": "Integer", "minimum": "2"})
		survey.questions[0].validation_rules_json = '{"min": 5}'
		survey.save()
		self.assertEqual((self._rules(survey), survey.questions[0].minimum), ({"min": 5}, "5"))

	# --- ask only if

	def test_ask_only_if_names_a_question_written_in_the_same_form(self):
		survey = self._saved(TOILET, {"label_en": "Test Writing who", "ask_if_question": TOILET["label_en"], "ask_if_answer": "Yes"})
		code = survey.questions[0].question_code
		self.assertEqual(self._schema(survey)["questions"][1]["conditional_logic"], {"depends_on": code, "equals": "Yes"})
		self.assertEqual(survey.questions[1].ask_if_question, code)
		survey.questions[1].ask_if_question = None
		survey.save()
		self.assertEqual((survey.questions[1].conditional_logic_json, survey.questions[1].ask_if_answer), (None, None))

	def test_ask_only_if_needs_an_answer(self):
		with self.assertRaises(frappe.ValidationError):
			self._saved(TOILET, {"label_en": "Test Writing who", "ask_if_question": TOILET["label_en"]})

	def test_several_answers_stay_as_json(self):
		logic = '{"depends_on": "a", "in": ["Yes", "Sometimes"]}'
		survey = self._saved({"label_en": "Test Writing who", "conditional_logic_json": logic})
		survey.save()
		self.assertEqual((survey.questions[0].conditional_logic_json, survey.questions[0].ask_if_question), (logic, None))

	# --- publishing

	def test_a_survey_that_would_stop_an_interviewer_is_not_published(self):
		who = {"label_en": "Test Writing who", "ask_if_question": TOILET["label_en"], "ask_if_answer": "Yes"}
		for questions, words in (
			([{**TOILET, "options_json": None}], "no choices"),
			([TOILET, {**who, "ask_if_answer": "Maybe"}], "not one of its choices"),
			([who, TOILET], "must come after"),
			([{**who, "ask_if_question": "gone"}], "not in this survey"),
			([{"label_en": "Test Writing n", "field_type": "Integer", "minimum": "9", "maximum": "3"}], "above its highest"),
		):
			with self.subTest(words=words), self.assertRaisesRegex(frappe.ValidationError, words):
				self._saved(*questions).submit()
		self._saved(TOILET, who).submit()

	def test_every_problem_is_named(self):
		choice = {"field_type": "Single Choice (Radio)", "options": []}
		schema = {"sections": [], "questions": [{**choice, "question_code": code, "label": code} for code in "ab"]}
		self.assertEqual(len(question_rule_problems(schema)), 2)

	# --- library questions

	def test_a_library_question_comes_with_its_answer_type_choices_and_limits(self):
		pick = self._question(label_en="Test Writing crop", question_code="test_writing_pick", field_category="Choice (Multi)", options_json="Wheat\nRice")
		number = self._question(label_en="Test Writing age", question_code="test_writing_age", field_category="Numerical", validation_rules_json='{"min": 18}')
		survey = self._saved({"question": pick.name}, {"question": number.name})
		first, second = self._schema(survey)["questions"]
		self.assertEqual((first["field_type"], first["options"]), ("Multiple Choice (Checkbox)", ["Wheat", "Rice"]))
		self.assertEqual((second["field_type"], second["validation_rules"]), ("Decimal", {"min": 18}))

	# --- surveys written before

	def test_the_patch_fills_the_plain_fields_only(self):
		survey = self._saved({"label_en": "Test Writing n", "field_type": "Integer", "validation_rules_json": '{"min": 5}'})
		row = survey.questions[0]
		frappe.db.set_value(row.doctype, row.name, "minimum", None)
		before = frappe.db.get_value(survey.doctype, survey.name, ["modified", "compiled_schema_json"])
		fill_plain_fields()
		self.assertEqual(frappe.db.get_value(row.doctype, row.name, ["minimum", "validation_rules_json"]), ("5", '{"min": 5}'))
		self.assertEqual(frappe.db.get_value(survey.doctype, survey.name, ["modified", "compiled_schema_json"]), before)

	def test_a_rule_that_cannot_be_read_shows_nothing(self):
		row = frappe._dict(field_type="Integer", validation_rules_json="[1]")
		self.assertIsNone(limit_fields(row)["minimum"])
