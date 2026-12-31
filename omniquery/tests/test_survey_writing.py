"""A survey is written in plain words: codes, sections and version numbers are filled in, choices are
typed one per line, and the words of questions and option sets can be translated where they are kept."""

import json
import unittest

import frappe

from omniquery.api.survey import get_bootstrap_data, list_active_templates
from omniquery.api.translations import get_languages, get_wording, save_wording
from omniquery.services.survey_codes import one_choice_per_line
from omniquery.tests.utils import delete_test_docs

PROJECT = "Test Survey Writing"
SET_NAME = "Test Writing Crops"


class TestSurveyWriting(unittest.TestCase):
	def setUp(self):
		frappe.set_user("Administrator")
		self._delete_test_docs()
		self.workspace = self._workspace("Test Writing One")
		self.project = frappe.get_doc({
			"doctype": "OmniQuery Project", "project_name": PROJECT, "status": "Active", "workspace": self.workspace,
			"grantor_organization": "Test",
			"supported_languages": [{"language": "en", "language_name": "English", "is_default": 1},
				{"language": "hi", "language_name": "Hindi"}],
		}).insert().name

	def tearDown(self):
		frappe.db.rollback()
		frappe.set_user("Administrator")
		self._delete_test_docs()
		frappe.db.commit()

	def _delete_test_docs(self):
		surveys = frappe.get_all("OmniQuery Template", {"title": ["like", "Test Writing%"]}, pluck="name", order_by="creation desc")
		delete_test_docs([("OmniQuery Template", {"name": name}) for name in surveys] + [
			("OmniQuery Question", {"label_en": ["like", "Test Writing%"]}),
			("OmniQuery Option Set", {"set_name": ["like", "Test Writing%"]}),
			("OmniQuery Project", {"project_name": PROJECT}),
			("OmniQuery Workspace", {"workspace_name": ["like", "Test Writing%"]}),
			("Translation", {"source_text": ["like", "Test Writing%"]}),
		])

	def _workspace(self, name):
		return frappe.get_doc({"doctype": "OmniQuery Workspace", "workspace_name": name,
			"slug": frappe.scrub(name).replace("_", "-"), "status": "Active", "workspace_admin": "Administrator"}).insert().name

	def _survey(self, questions, sections=(), **values):
		return frappe.get_doc({"doctype": "OmniQuery Template", "title": "Test Writing Survey", "project": self.project,
			"sections": list(sections), "questions": questions, **values})

	def _question(self, **values):
		return frappe.get_doc({"doctype": "OmniQuery Question", "scope": "Platform", "label_en": "Test Writing Crop",
			"field_category": "Choice (Single)", "status": "Active", **values}).insert()

	def _option_set(self, *labels):
		return frappe.get_doc({"doctype": "OmniQuery Option Set", "set_name": SET_NAME, "scope": "Platform",
			"options": [{"label_text": label} for label in labels]}).insert()

	def _schema(self, survey):
		return json.loads(frappe.db.get_value("OmniQuery Template", survey.name, "compiled_schema_json"))

	# --- codes and sections

	def test_a_survey_needs_only_titles_and_questions(self):
		survey = self._survey(
			[{"label_en": "Test Writing: Your name?"}, {"label_en": "Test Writing: Your name?"}, {"label_en": "आपका गाँव"}],
			[{"section_title": "Test Writing About You"}, {"section_title": "Test Writing About You"}]).insert()
		sections = [row.section_code for row in survey.sections]
		codes = [row.question_code for row in survey.questions]
		self.assertEqual(len(set(sections)), 2)
		self.assertEqual(len(set(codes)), 3)
		self.assertTrue(all(sections) and all(codes))
		self.assertEqual(codes[0], "test_writing_your_name")
		survey.submit()
		self.assertEqual(survey.status, "Published")

	def test_codes_never_change_once_given(self):
		survey = self._survey([{"label_en": "Test Writing first wording"}], [{"section_title": "Test Writing A"}]).insert()
		before = (survey.sections[0].section_code, survey.questions[0].question_code)
		survey.sections[0].section_title, survey.questions[0].label_en = "Test Writing B", "Test Writing other wording"
		survey.save()
		self.assertEqual((survey.sections[0].section_code, survey.questions[0].question_code), before)

	def test_a_question_goes_into_the_section_above_it(self):
		survey = self._survey(
			[{"label_en": "Test Writing 1"}, {"label_en": "Test Writing 2", "section_code": "Test Writing Money"}, {"label_en": "Test Writing 3"}],
			[{"section_title": "Test Writing People"}, {"section_title": "Test Writing Money"}]).insert()
		people, money = (row.section_code for row in survey.sections)
		self.assertEqual([row.section_code for row in survey.questions], [people, money, money])

	def test_questions_without_any_section_get_one(self):
		survey = self._survey([{"label_en": "Test Writing only question"}]).insert()
		self.assertEqual(len(survey.sections), 1)
		self.assertEqual(survey.questions[0].section_code, survey.sections[0].section_code)

	def test_an_automatic_code_is_not_used_anywhere_else(self):
		# translations are kept by question code, and a code in the library links the question
		self._question(label_en="Test Writing library", question_code="test_writing_shared")
		first = self._survey([{"label_en": "Test Writing shared"}]).insert()
		second = self._survey([{"label_en": "Test Writing shared"}]).insert()
		codes = [first.questions[0].question_code, second.questions[0].question_code]
		self.assertEqual(len({*codes, "test_writing_shared"}), 3)
		self.assertFalse(first.questions[0].question)

	def test_a_library_question_brings_its_own_code(self):
		question = self._question(question_code="test_writing_crop")
		survey = self._survey([{"question": question.name}]).insert()
		self.assertEqual(survey.questions[0].question_code, "test_writing_crop")

	def test_a_code_does_not_link_another_workspaces_question(self):
		other = self._workspace("Test Writing Two")
		self._question(label_en="Test Writing private", question_code="test_writing_private", scope="Workspace", workspace=other)
		survey = self._survey([{"label_en": "Test Writing mine", "question_code": "test_writing_private"}]).insert()
		self.assertFalse(survey.questions[0].question)

	# --- choices

	def test_choices_are_typed_one_per_line(self):
		survey = self._survey([{"label_en": "Test Writing choice", "field_type": "Single Choice (Radio)",
			"options_json": " Wheat \n\nRice, basmati\nWheat\n5"}]).insert()
		self.assertEqual(self._schema(survey)["questions"][0]["options"], ["Wheat", "Rice, basmati", "5"])

	def test_choices_already_kept_as_json_still_work(self):
		for kept in (["No", "Yes"], [0, 1], {"Baran": ["Baran"]}):
			with self.subTest(kept=kept):
				survey = self._survey([{"label_en": "Test Writing choice", "options_json": json.dumps(kept)}]).insert()
				self.assertEqual(self._schema(survey)["questions"][0]["options"], kept)

	def test_a_list_kept_as_json_opens_as_lines(self):
		for kept, shown in (
			('["No", "Yes"]', "No\nYes"), ("A\nB", "A\nB"), ('[" A", "B"]', '[" A", "B"]'), ("[0, 1]", "[0, 1]"),
			('[{"value": "a", "label": "A"}]', '[{"value": "a", "label": "A"}]'), (None, None),
		):
			self.assertEqual(one_choice_per_line(kept), shown)

	def test_a_library_questions_wording_is_kept_on_the_row(self):
		question = frappe.db.get_value("OmniQuery Question", {"label_en": ["is", "set"], "scope": "Platform"}, ["name", "label_en"])
		if not question:
			self.skipTest("No library question on this site")
		survey = self._survey([{"question": question[0]}]).insert()
		self.assertEqual(survey.questions[0].label_en, question[1])

	# --- versions

	def test_each_new_version_counts_up(self):
		survey = self._survey([{"label_en": "Test Writing v"}]).insert()
		versions = [survey.version]
		for _ in range(2):
			survey.submit()
			survey.cancel()
			earlier, survey = survey, frappe.copy_doc(survey)
			survey.docstatus, survey.amended_from = 0, earlier.name
			versions.append(survey.insert().version)
		self.assertEqual(versions, [1, 2, 3])

	def test_a_version_can_replace_the_earlier_one(self):
		first = self._survey([{"label_en": "Test Writing v"}]).insert()
		first.submit()
		second = frappe.copy_doc(first)
		second.docstatus, second.amended_from, second.replaces_earlier_version = 0, first.name, 1
		second.insert()
		self.assertEqual(self._offered(first, second), [first.name])
		second.submit()
		self.assertEqual(self._offered(first, second), [second.name])
		self.assertEqual(frappe.db.get_value(first.doctype, first.name, "docstatus"), 1)

	def test_the_app_knows_which_versions_a_survey_replaced(self):
		first = self._survey([{"label_en": "Test Writing v"}]).insert()
		first.submit()
		self.assertEqual(self._replaces(first), [])
		second = self._next_version(first, replaces_earlier_version=1)
		self.assertEqual(self._replaces(first), [], "a draft replaces nothing yet")
		second.submit()
		third = self._next_version(second, replaces_earlier_version=1)
		third.submit()
		self.assertEqual(self._replaces(third), [second.name, first.name])

	def test_a_version_used_beside_the_earlier_one_does_not_take_its_link(self):
		first = self._survey([{"label_en": "Test Writing v"}]).insert()
		first.submit()
		second = self._next_version(first, replaces_earlier_version=0)
		second.submit()
		self.assertEqual(self._replaces(second), [])

	def _next_version(self, survey, **values):
		newer = frappe.copy_doc(survey)
		newer.update({"docstatus": 0, "amended_from": survey.name, **values})
		return newer.insert()

	def _replaces(self, survey):
		"""The versions it stands in for, which both lists the app reads must agree on."""
		lists = (list_active_templates(), get_bootstrap_data()["templates"])
		found = [next(row["replaces"] for row in rows if row["name"] == survey.name) for rows in lists]
		self.assertEqual(found[0], found[1])
		return found[0]

	def _offered(self, *surveys):
		"""Which of them the app lists for a new interview."""
		listed = {survey["name"] for survey in list_active_templates()}
		return [survey.name for survey in surveys if survey.name in listed]

	# --- translations

	def test_an_option_sets_translation_reaches_published_surveys(self):
		self._option_set("Test Writing Wheat", "Test Writing Rice")
		question = self._question(options_set=SET_NAME)
		survey = self._survey([{"question": question.name}]).insert()
		survey.submit()
		before = self._schema(survey)["questions"][0]

		wording = get_wording("OmniQuery Option Set", SET_NAME, "hi")["texts"]
		self.assertEqual([text["source_text"] for text in wording], ["Test Writing Wheat", "Test Writing Rice"])
		save_wording("OmniQuery Option Set", SET_NAME, "hi", {"Test Writing Wheat": "गेहूँ"})

		after = self._schema(survey)["questions"][0]
		self.assertEqual(after["options"], before["options"])
		self.assertEqual(after["options_translations"]["hi"], ["गेहूँ", "Test Writing Rice"])
		self.assertEqual(get_wording("OmniQuery Option Set", SET_NAME, "hi")["texts"][0]["translated_text"], "गेहूँ")

	def test_translating_does_not_change_what_a_published_survey_offers(self):
		option_set = self._option_set("Test Writing Wheat")
		survey = self._survey([{"question": self._question(options_set=SET_NAME).name}]).insert()
		survey.submit()
		option_set.append("options", {"label_text": "Test Writing Rice"})
		option_set.save()
		save_wording("OmniQuery Option Set", SET_NAME, "hi", {"Test Writing Wheat": "गेहूँ"})
		self.assertEqual(self._schema(survey)["questions"][0]["options"], ["Test Writing Wheat"])

	def test_interviewers_see_an_options_wording_not_its_code(self):
		option_set = self._option_set("Test Writing Wheat")
		option_set.options[0].option_code = "W1"
		option_set.save()
		question = self._schema(self._survey([{"question": self._question(options_set=SET_NAME).name}]).insert())["questions"][0]
		self.assertEqual(question["options"], ["W1"])
		self.assertEqual(question["options_translations"]["en"], ["Test Writing Wheat"])

	def test_a_questions_translation_reaches_its_surveys(self):
		question = self._question(question_code="test_writing_crop")
		survey = self._survey([{"question": question.name}]).insert()
		save_wording("OmniQuery Question", question.name, "hi", {"Test Writing Crop": "फसल"})
		self.assertEqual(self._schema(survey)["questions"][0]["label_translations"]["hi"], "फसल")

	def test_an_empty_translation_removes_it(self):
		self._option_set("Test Writing Wheat")
		save_wording("OmniQuery Option Set", SET_NAME, "hi", {"Test Writing Wheat": "गेहूँ"})
		save_wording("OmniQuery Option Set", SET_NAME, "hi", {"Test Writing Wheat": ""})
		self.assertFalse(get_wording("OmniQuery Option Set", SET_NAME, "hi")["texts"][0]["translated_text"])

	def test_translating_starts_with_a_language_the_projects_use(self):
		frappe.db.delete("OmniQuery Supported Language", {"parenttype": "OmniQuery Project"})
		self.assertEqual(get_languages()[0].code, "hi")
		project = frappe.get_doc("OmniQuery Project", self.project)
		project.set("supported_languages", [{"language": "ta", "language_name": "Tamil"}])
		project.save()
		self.assertEqual(get_languages()[0].code, "ta")

	def test_only_the_records_own_words_can_be_translated(self):
		self._option_set("Test Writing Wheat")
		with self.assertRaises(frappe.ValidationError):
			save_wording("OmniQuery Option Set", SET_NAME, "hi", {"Save": "x"})
		with self.assertRaises(frappe.ValidationError):
			get_wording("User", "Administrator", "hi")

	def test_translating_needs_write_access(self):
		self._option_set("Test Writing Wheat")
		frappe.set_user("Guest")
		for call in (lambda: get_wording("OmniQuery Option Set", SET_NAME, "hi"),
				lambda: save_wording("OmniQuery Option Set", SET_NAME, "hi", {"Test Writing Wheat": "x"})):
			with self.assertRaises(frappe.PermissionError):
				call()
