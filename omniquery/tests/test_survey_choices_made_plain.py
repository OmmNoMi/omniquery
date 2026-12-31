"""A survey is in English until another language is chosen, and open to its whole team until some are chosen."""

import json

import frappe
from frappe.tests import IntegrationTestCase

from omniquery.api.survey import get_available_languages
from omniquery.patches.v1_0 import hindi_only_where_it_is_written, limit_ticked_where_people_are_listed

TEMPLATE = "OmniQuery Template"


class TestSurveyChoicesMadePlain(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		cls.project = frappe.get_doc({
			"doctype": "OmniQuery Project",
			"project_name": "Plain Choices Project",
			"grantor_organization": "Plain Choices Funder",
			"status": "Active",
		}).insert(ignore_permissions=True)

	def survey(self, languages=(), **values):
		return frappe.get_doc({
			"doctype": TEMPLATE,
			"title": f"Plain Choices {frappe.generate_hash(length=6)}",
			"project": self.project.name,
			"supported_languages": [{"language": language} for language in languages],
			"sections": [{"section_code": "SEC_1", "section_title": "Pump"}],
			"questions": [
				{"section_code": "SEC_1", "question_code": "pump_ok", "label_en": "Does this pump work?", "field_type": "Text"}
			],
			**values,
		}).insert(ignore_permissions=True)

	def offered(self, name):
		schema = json.loads(frappe.db.get_value(TEMPLATE, name, "compiled_schema_json"))
		return [language["code"] for language in schema["supported_languages"]], schema["default_language"]

	def test_english_alone_until_a_language_is_chosen(self):
		survey = self.survey()
		survey.submit()
		self.assertEqual(self.offered(survey.name), (["en"], "en"))
		self.assertEqual([language["code"] for language in get_available_languages(survey.name)], ["en"])

	def test_english_stays_beside_a_chosen_language(self):
		survey = self.survey(languages=["hi"])
		survey.submit()
		self.assertEqual(self.offered(survey.name), (["en", "hi"], "en"))

	def test_hindi_stays_where_it_was_written(self):
		plain, written = self.survey(), self.survey()
		for survey in (plain, written):
			survey.submit()
			self._as_it_was_compiled(survey.name)
		frappe.get_doc({
			"doctype": "Translation",
			"language": "hi",
			"source_text": "Does this pump work?",
			"translated_text": "क्या यह पंप चलता है?",
			"context": written.name,
		}).insert(ignore_permissions=True)

		for _again in range(2):
			hindi_only_where_it_is_written.execute()
			self.assertEqual(self.offered(plain.name), (["en"], "en"))
			self.assertEqual(self.offered(written.name), (["en", "hi"], "hi"))
			named = frappe.get_all("OmniQuery Supported Language", {"parent": written.name}, pluck="language", order_by="idx")
			self.assertEqual(named, ["en", "hi"])

	def _as_it_was_compiled(self, name):
		schema = json.loads(frappe.db.get_value(TEMPLATE, name, "compiled_schema_json"))
		schema.update(supported_languages=[{"code": "en"}, {"code": "hi"}], default_language="hi")
		frappe.db.set_value(TEMPLATE, name, "compiled_schema_json", json.dumps(schema))

	def test_unticking_the_limit_opens_the_survey_again(self):
		survey = self.survey(limit_to_some=1, allowed_users="a@example.com", allowed_roles="OmniQuery User")
		survey.limit_to_some = 0
		survey.save(ignore_permissions=True)
		self.assertFalse(survey.allowed_users or survey.allowed_roles)

	def test_lists_from_an_import_tick_the_limit(self):
		self.assertEqual(self.survey(allowed_users="a@example.com").limit_to_some, 1)
		self.assertEqual(self.survey().limit_to_some, 0)

	def test_a_limit_without_anybody_is_not_published(self):
		survey = self.survey(limit_to_some=1)
		self.assertRaises(frappe.ValidationError, survey.submit)
		self.survey(limit_to_some=1, is_public=1).submit()
		self.survey(limit_to_some=1, allowed_roles="OmniQuery User").submit()

	def test_surveys_already_limited_show_it(self):
		survey, everyone = self.survey(), self.survey()
		frappe.db.set_value(TEMPLATE, survey.name, "allowed_users", "a@example.com")
		limit_ticked_where_people_are_listed.execute()
		self.assertEqual(frappe.db.get_value(TEMPLATE, survey.name, "limit_to_some"), 1)
		self.assertEqual(frappe.db.get_value(TEMPLATE, everyone.name, "limit_to_some"), 0)
