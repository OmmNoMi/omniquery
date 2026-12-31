"""The library questions offered while a survey is being written."""
from pathlib import Path

import frappe

from omniquery.api.question_library import get_question_for_row, search_questions
from omniquery.card_layouts import LAYOUTS
from omniquery.services.schema_compiler import library_context, option_set_context
from omniquery.tests.test_workspace_access import MANAGER, SITE, TwoWorkspaces

PROJECT, TEMPLATE, QUESTION = "OmniQuery Project", "OmniQuery Template", "OmniQuery Question"


class TestQuestionLibrary(TwoWorkspaces):
	def setUp(self):
		super().setUp()
		self.names = {key: self.records[key][QUESTION] for key in ("A", "B")}
		self.publish(*self.names.values(), self.platform_question)

	def publish(self, *names, **values):
		for name in names:
			frappe.db.set_value(QUESTION, name, {"status": "Active", "docstatus": 1, **values})

	def offered(self, key="A", txt="", **filters):
		"""Which of this test's own questions a workspace's survey is offered."""
		survey = {"project": self.records[key][PROJECT], "survey": self.records[key][TEMPLATE]}
		rows = search_questions(QUESTION, txt, "name", 0, 1000, {**survey, **filters}, as_dict=True)
		mine = {self.names["A"]: "A", self.names["B"]: "B", self.platform_question: "shared"}
		return {mine[row["name"]] for row in rows if row["name"] in mine}

	def test_a_survey_is_offered_its_own_workspaces_and_shared_questions(self):
		# someone who reads both workspaces is still offered only what this survey may ask
		for user in (MANAGER, SITE):
			with self.subTest(user):
				self.as_user(user)
				self.assertEqual(self.offered(), {"A", "shared"})

	def test_reading_rights_still_hold(self):
		self.as_user(MANAGER)
		self.assertEqual(self.offered("B"), {"shared"})
		self.assertEqual(self.offered(current=self.names["B"]), {"A", "shared"})

	def test_a_question_for_one_project_or_survey_stays_there(self):
		own = self.records["A"]
		other = self.records["B"]
		self.as_user("Administrator")
		cases = [
			({"scope": "Project", "project": own[PROJECT]}, True),
			({"scope": "Project", "project": other[PROJECT]}, False),
			({"scope": "Survey", "survey_template": own[TEMPLATE]}, True),
			({"scope": "Survey", "survey_template": other[TEMPLATE], "project": own[PROJECT]}, False),
		]
		for values, found in cases:
			with self.subTest(values):
				self.publish(self.names["A"], **values)
				self.assertEqual("A" in self.offered(), found)

	def test_only_published_questions_are_offered(self):
		self.as_user(MANAGER)
		for values in ({"status": "Draft", "docstatus": 0}, {"status": "Active", "docstatus": 0}, {"status": "Inactive"}, {"status": "Inactive", "docstatus": 2}):
			with self.subTest(values):
				self.publish(self.names["A"], **values)
				self.assertEqual(self.offered(), {"shared"})
				self.assertEqual(self.offered(current=self.names["A"]), {"A", "shared"}, "a row keeps what it asks")

	def test_questions_already_asked_are_left_out(self):
		self.as_user(MANAGER)
		# Frappe's picker sends the filter with its operator
		for asked in (["in", [self.names["A"]]], [self.names["A"]]):
			self.assertEqual(self.offered(already_asked=asked), {"shared"})

	def test_a_question_is_found_by_its_words_its_choices_or_its_kind(self):
		self.as_user(MANAGER)
		self.publish(
			self.names["A"], label_en="Which crop do you grow?", field_category="Choice (Single)", options_json='["Sugarcane", "Wheat"]'
		)
		for txt, found in (("crop", True), ("sugarc", True), ("pick one", True), ("goats", False)):
			with self.subTest(txt):
				self.assertEqual("A" in self.offered(txt=txt), found)
		survey = {"project": self.records["A"][PROJECT]}
		row = next(r for r in search_questions(QUESTION, "crop", "name", 0, 1000, survey, as_dict=True) if r["name"] == self.names["A"])
		self.assertEqual((row["kind_of_answer"], row["choices"]), ("Pick one", "Sugarcane, Wheat"))

	def test_a_question_is_found_by_the_words_of_its_choice_list(self):
		self.as_user(MANAGER)
		options_set = frappe.db.get_value("OmniQuery Option Item", {"label_text": ["is", "set"]}, ["parent", "label_text"], as_dict=True)
		self.publish(self.names["A"], label_en="Any?", options_json=None, options_set=options_set.parent)
		self.assertIn("A", self.offered(txt=options_set.label_text))

	def test_the_picker_says_whose_question_it_is(self):
		self.as_user("Administrator")
		survey = {"project": self.records["A"][PROJECT], "survey": self.records["A"][TEMPLATE]}

		def rows(**filters):
			return search_questions(QUESTION, "", "name", 0, 100, {**survey, **filters}, as_dict=True)

		words = {"Platform": "Platform", "Workspace": "This workspace", "Project": "This project", "Survey": "This survey"}
		found = {row["name"]: row["belongs_to"] for row in rows()}
		scopes = dict(frappe.get_all(QUESTION, {"name": ["in", list(found)]}, ["name", "scope"], as_list=True))
		self.assertEqual(found, {name: words[scope] for name, scope in scopes.items()})
		self.assertIn(self.names["A"], found)
		for scope in words:
			self.assertEqual({row["name"] for row in rows(scope=scope)}, {name for name in found if scopes[name] == scope})

	def test_the_picker_says_what_a_question_is_already_translated_into(self):
		"""Its choices count too, also those of a choice list: a half translated question is not ready."""
		self.as_user("Administrator")
		name, survey = self.names["A"], {"project": self.records["A"][PROJECT]}
		choices = frappe.get_doc({
			"doctype": "OmniQuery Option Set", "set_name": "Picker test", "scope": "Platform",
			"options": [{"option_code": "zz", "label_text": "Zz picker choice"}],
		}).insert(ignore_permissions=True)
		self.publish(name, label_en="Zz picker question?", field_category="Choice (Single)", options_json=None, options_set=choices.name)

		def row(**filters):
			rows = search_questions(QUESTION, "zz picker", "name", 0, 20, {**survey, **filters}, as_dict=True)
			return next((r for r in rows if r["name"] == name), None)

		def translate(text, context):
			frappe.get_doc({"doctype": "Translation", "language": "hi", "source_text": text, "translated_text": "x", "context": context}).insert()

		self.assertEqual(row()["translated_into"], "English only")
		translate("Zz picker question?", library_context(name))
		self.assertEqual(row()["translated_into"], "English only")
		self.assertIsNone(row(ready_in="hi"))
		translate("Zz picker choice", option_set_context(choices.name))
		self.assertEqual(row()["translated_into"], frappe.db.get_value("Language", "hi", "language_name"))
		self.assertTrue(row(ready_in="hi", kind="Choice (Single)"))
		self.assertIsNone(row(kind="Numerical"))

	def test_a_row_shows_the_kind_of_answer_before_the_survey_is_saved(self):
		self.as_user("Administrator")
		name = self.names["A"]
		for kind, field_type in (("Numerical", "Decimal"), ("Choice (Multi)", "Multiple Choice (Checkbox)")):
			self.publish(name, label_en="How many?", field_category=kind, control_variant="Auto")
			self.assertEqual(get_question_for_row(name), {"label_en": "How many?", "field_type": field_type})
		self.as_user(MANAGER)
		with self.assertRaises(frappe.PermissionError):
			get_question_for_row(self.names["B"])

	def test_a_question_is_added_in_the_survey_and_never_from_the_library(self):
		"""Only a draft survey takes questions, so nothing outside its form offers to add one."""
		self.assertNotIn("add_to_survey", frappe.as_json(LAYOUTS[QUESTION]))
		scripts = Path(frappe.get_app_path("omniquery", "public", "js")).glob("*.js")
		self.assertEqual([path.name for path in scripts if "add_to_survey" in path.read_text()], [])
