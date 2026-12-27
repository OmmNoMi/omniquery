import json
import unittest

import frappe
from omniquery.api.survey import (
	get_available_languages,
	get_translations,
	save_template_field_translations,
)
from omniquery.services.schema_compiler import compile_template_schema
from omniquery.tests.utils import delete_test_docs

QUESTION_CODES = ["Q_ART_EXPERIENCE", "Q_CRAFT_CATEGORY"]


class TestNativeFrappeTranslations(unittest.TestCase):
	def setUp(self):
		self.project_name = "PROJ-Rajasthan Handicrafts 2026"
		self.template_title = "Test Artisan Socioeconomic Survey"

		# Clean up any leftover test docs
		self._delete_test_docs()

		# Ensure custom regional language exists in Language master
		if not frappe.db.exists("Language", "mwr"):
			frappe.get_doc({
				"doctype": "Language",
				"language_code": "mwr",
				"language_name": "Marwari",
			}).insert(ignore_permissions=True)

		# 1. Create Project with scoped supported languages: English (en), Hindi (hi), Marwari (mwr)
		self.project = frappe.get_doc({
			"doctype": "OmniQuery Project",
			"project_name": "Rajasthan Handicrafts 2026",
			"grantor_organization": "State Crafts Council",
			"status": "Active",
			"supported_languages": [
				{"doctype": "OmniQuery Supported Language", "language": "en", "language_name": "English", "is_default": 0},
				{"doctype": "OmniQuery Supported Language", "language": "hi", "language_name": "Hindi", "is_default": 1},
				{"doctype": "OmniQuery Supported Language", "language": "mwr", "language_name": "Marwari", "is_default": 0},
			]
		}).insert(ignore_permissions=True)

		# 2. Create Template under this Project
		self.template = frappe.get_doc({
			"doctype": "OmniQuery Template",
			"title": self.template_title,
			"project": self.project.name,
			"version": 1,
			"sections": [
				{
					"section_code": "SEC_CRAFT",
					"section_title": "Artisan Background & Profile",
					"display_order": 1,
				}
			],
			"questions": [
				{
					"section_code": "SEC_CRAFT",
					"question_code": "Q_ART_EXPERIENCE",
					"label_en": "Years of craft experience?",
					"field_type": "Integer",
					"is_mandatory": 1,
				},
				{
					"section_code": "SEC_CRAFT",
					"question_code": "Q_CRAFT_CATEGORY",
					"label_en": "Primary craft category",
					"field_type": "Single Choice (Radio)",
					"is_mandatory": 1,
					"options_json": json.dumps(["Pottery", "Weaving", "Wood carving"]),
				}
			]
		}).insert(ignore_permissions=True)
		# publishing is a submit (#28); translations are added to a published template
		self.template.submit()

	def test_project_scoped_language_inheritance(self):
		"""Template inherits supported languages from Project when not explicitly overridden."""
		compile_template_schema(self.template)
		schema = json.loads(self.template.compiled_schema_json)

		supported_langs = schema.get("supported_languages", [])
		lang_codes = [l["code"] for l in supported_langs]

		self.assertIn("en", lang_codes)
		self.assertIn("hi", lang_codes)
		self.assertIn("mwr", lang_codes)
		self.assertEqual(schema.get("default_language"), "hi")

	def test_tab_translation_save_and_schema_compilation(self):
		"""Saving translations writes to MariaDB tabTranslation and recompiles schema with field-level translations."""
		translations_to_save = [
			{
				"source_text": "Artisan Background & Profile",
				"translated_text": "कारीगर पृष्ठभूमि और प्रोफ़ाइल",
				"context": self.template.name,
			},
			{
				"source_text": "Years of craft experience?",
				"translated_text": "शिल्प अनुभव के वर्ष?",
				"context": "Q_ART_EXPERIENCE",
			},
			{
				"source_text": "Pottery",
				"translated_text": "मिट्टी के बर्तन",
				"context": "Q_CRAFT_CATEGORY",
			},
			{
				"source_text": "Weaving",
				"translated_text": "बुनाई",
				"context": "Q_CRAFT_CATEGORY",
			},
		]

		res = save_template_field_translations(self.template.name, "hi", translations_to_save)
		self.assertTrue(res["success"])
		self.assertEqual(res["updated_count"], 4)

		# Verify MariaDB tabTranslation records exist
		tr_records = frappe.get_all(
			"Translation",
			filters={"language": "hi", "context": ["in", [self.template.name, "Q_ART_EXPERIENCE", "Q_CRAFT_CATEGORY"]]},
			fields=["source_text", "translated_text", "context"]
		)
		self.assertEqual(len(tr_records), 4)

		# Reload template and verify compiled schema dictionary has field-level translations
		self.template.reload()
		schema = json.loads(self.template.compiled_schema_json)

		# Check section translation
		sec = schema["sections"][0]
		self.assertIn("hi", sec["section_title_translations"])
		self.assertEqual(sec["section_title_translations"]["hi"], "कारीगर पृष्ठभूमि और प्रोफ़ाइल")

		# Check question label translation
		q1 = next(q for q in schema["questions"] if q["question_code"] == "Q_ART_EXPERIENCE")
		self.assertIn("hi", q1["label_translations"])
		self.assertEqual(q1["label_translations"]["hi"], "शिल्प अनुभव के वर्ष?")

		# Check choice options translations
		q2 = next(q for q in schema["questions"] if q["question_code"] == "Q_CRAFT_CATEGORY")
		self.assertIn("hi", q2["options_translations"])
		self.assertIn("मिट्टी के बर्तन", q2["options_translations"]["hi"])
		self.assertIn("बुनाई", q2["options_translations"]["hi"])

	def test_get_translations_api(self):
		"""get_translations API returns structured sections, questions and existing translations."""
		# Seed a translation
		frappe.get_doc({
			"doctype": "Translation",
			"language": "hi",
			"source_text": "Years of craft experience?",
			"translated_text": "अनुभव के वर्ष?",
			"context": "Q_ART_EXPERIENCE",
		}).insert(ignore_permissions=True)

		data = get_translations(self.template.name, "hi")
		self.assertEqual(data["template_name"], self.template.name)
		self.assertEqual(data["language_code"], "hi")
		self.assertTrue(len(data["questions"]) >= 2)
		self.assertEqual(data["translations"].get("Years of craft experience?"), "अनुभव के वर्ष?")

	def _save(self, *rows):
		return save_template_field_translations(
			self.template.name,
			"mwr",
			[{"context": code, "source_text": text, "translated_text": wording} for code, text, wording in rows],
		)

	def _choices(self):
		"""Each question's choices as (Manage Translations' value, what the survey shows)."""
		self.template.reload()
		compiled = {
			q["question_code"]: q["options_translations"]["mwr"]
			for q in json.loads(self.template.compiled_schema_json)["questions"]
		}
		return {
			q["code"]: list(zip(q["translated_options"], compiled[q["code"]], strict=True))
			for q in get_translations(self.template.name, "mwr")["questions"]
		}

	def _offer(self, choices):
		for row in self.template.questions:
			row.db_set("options_json", json.dumps(choices))
		self.template.reload()

	def test_same_choice_in_two_questions_keeps_its_own_translation(self):
		self._offer(["Other"])
		self._save(("Q_ART_EXPERIENCE", "Other", "MW-ONE"))
		self.assertEqual(
			self._choices(), {"Q_ART_EXPERIENCE": [("MW-ONE", "MW-ONE")], "Q_CRAFT_CATEGORY": [(None, "Other")]}
		)
		self._save(("Q_CRAFT_CATEGORY", "Other", "MW-TWO"))
		self.assertEqual(
			self._choices(), {"Q_ART_EXPERIENCE": [("MW-ONE", "MW-ONE")], "Q_CRAFT_CATEGORY": [("MW-TWO", "MW-TWO")]}
		)

	def test_a_choice_that_is_a_number_is_translated(self):
		self._offer([0, 1])
		self._save(("Q_CRAFT_CATEGORY", 0, "MW-ZERO"), ("Q_CRAFT_CATEGORY", 1, "MW-ONE"))
		self.assertEqual(self._choices()["Q_CRAFT_CATEGORY"], [("MW-ZERO", "MW-ZERO"), ("MW-ONE", "MW-ONE")])

	def test_an_emptied_translation_is_removed(self):
		self._offer(["Other"])
		self._save(("Q_ART_EXPERIENCE", "Other", "MW-ONE"), ("Q_CRAFT_CATEGORY", "Other", "MW-TWO"))
		self._save(("Q_ART_EXPERIENCE", "Other", ""))
		self.assertEqual(
			self._choices(), {"Q_ART_EXPERIENCE": [(None, "Other")], "Q_CRAFT_CATEGORY": [("MW-TWO", "MW-TWO")]}
		)

	def test_a_section_and_a_label_return_their_translation(self):
		self._save(
			(self.template.name, "Artisan Background & Profile", "MW-SECTION"),
			("Q_CRAFT_CATEGORY", "Primary craft category", "MW-LABEL"),
		)
		data = get_translations(self.template.name, "mwr")
		self.assertEqual(data["sections"][0]["translated_title"], "MW-SECTION")
		self.assertEqual([q["translated_label"] for q in data["questions"]], [None, "MW-LABEL"])

	def tearDown(self):
		self._delete_test_docs()
		frappe.db.commit()

	def _delete_test_docs(self):
		templates = frappe.get_all("OmniQuery Template", {"title": self.template_title}, pluck="name")
		delete_test_docs([
			("OmniQuery Template", {"title": self.template_title}),
			*[("OmniQuery Question", {"survey_template": template}) for template in templates],
			("OmniQuery Question", {"question_code": ["in", QUESTION_CODES]}),
			("OmniQuery Project", {"project_name": "Rajasthan Handicrafts 2026"}),
			("Translation", {"context": ["in", [self.template_title, *templates, *QUESTION_CODES]]}),
		])
