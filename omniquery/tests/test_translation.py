import json
import unittest

import frappe
from frappe.desk.form.load import run_onload

from omniquery.api.survey import (
	get_available_languages,
	get_translations,
	save_template_field_translations,
)
from omniquery.api.translations import get_translation_progress, get_wording, save_wording, search_languages
from omniquery.patches.v1_0 import translations_stay_with_their_survey
from omniquery.services.schema_compiler import (
	compile_template_schema,
	library_context,
	parse_choices,
	refresh_translations,
	survey_context,
)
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
			filters={"language": "hi", "context": ["like", f"{self.template.name}%"]},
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

	def test_a_survey_language_is_found_by_its_english_name_even_when_the_app_does_not_use_it(self):
		def found(txt, already_added=()):
			filters = {"already_added": list(already_added)}
			rows = search_languages("Language", txt, "name", 0, 20, filters)
			return [row[0] for row in rows]

		self.assertFalse(frappe.db.get_value("Language", "mr", "enabled"), "needs a language that is off in the app")
		for txt in ("Marathi", "marat", "मराठी", "mr"):
			self.assertIn("mr", found(txt))
		self.assertEqual(found("english")[0], "en")
		self.assertNotIn("mr", found("Marathi", ["mr"]))

	def test_get_translations_api(self):
		"""get_translations API returns structured sections, questions and existing translations."""
		# Seed a translation
		frappe.get_doc({
			"doctype": "Translation",
			"language": "hi",
			"source_text": "Years of craft experience?",
			"translated_text": "अनुभव के वर्ष?",
			"context": survey_context(self.template.name, "Q_ART_EXPERIENCE"),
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

	def _shown(self, survey, code="Q_CRAFT_CATEGORY"):
		"""What the survey calls the question and its choices in Marwari."""
		schema = json.loads(frappe.db.get_value("OmniQuery Template", survey, "compiled_schema_json"))
		question = next(q for q in schema["questions"] if q["question_code"] == code)
		return [question["label_translations"]["mwr"], *question["options_translations"]["mwr"]]

	def _another_survey(self, **changes):
		survey = frappe.copy_doc(self.template)
		survey.update({"docstatus": 0, "status": "Draft", **changes})
		return survey.insert(ignore_permissions=True)

	def _library_question(self):
		return frappe.get_doc({
			"doctype": "OmniQuery Question",
			"question_code": "Q_CRAFT_CATEGORY",
			"label_en": "Primary craft category",
			"field_category": "Choice (Single)",
			"options_json": json.dumps(["Pottery", "Weaving", "Wood carving"]),
			"scope": "Platform",
		}).insert(ignore_permissions=True)

	def test_a_translation_stays_in_its_survey_when_another_uses_the_same_code(self):
		other = self._another_survey()
		self._save(("Q_CRAFT_CATEGORY", "Primary craft category", "MW-LABEL"), ("Q_CRAFT_CATEGORY", "Pottery", "MW-POT"))
		other.save(ignore_permissions=True)
		self.assertEqual(self._shown(self.template.name), ["MW-LABEL", "MW-POT", "Weaving", "Wood carving"])
		self.assertEqual(self._shown(other.name), ["Primary craft category", "Pottery", "Weaving", "Wood carving"])
		self.assertEqual([q["translated_label"] for q in get_translations(other.name, "mwr")["questions"]], [None, None])

	def test_translating_a_library_question_in_a_survey_keeps_it_the_library_question(self):
		library = self._library_question()
		other = self._another_survey()
		other.questions[1].question = library.name
		other.save(ignore_permissions=True)
		save_wording("OmniQuery Question", library.name, "mwr", {"Primary craft category": "LIB-LABEL", "Pottery": "LIB-POT"})
		save_template_field_translations(
			other.name, "mwr", [{"context": "Q_CRAFT_CATEGORY", "source_text": "Pottery", "translated_text": "MW-POT"}]
		)
		other.reload()
		self.assertEqual(other.questions[1].question, library.name)
		self.assertEqual(self._shown(other.name)[:2], ["LIB-LABEL", "MW-POT"])
		wording = get_translations(other.name, "mwr")
		self.assertEqual(wording["questions"][1]["translated_label"], None)
		self.assertEqual(wording["shared_translations"]["Primary craft category"], "LIB-LABEL")

	def test_a_new_version_keeps_the_translations_and_then_goes_its_own_way(self):
		self._save(
			(self.template.name, "Artisan Background & Profile", "MW-SECTION"),
			("Q_CRAFT_CATEGORY", "Primary craft category", "MW-LABEL"),
			("Q_CRAFT_CATEGORY", "Pottery", "MW-POT"),
		)
		second = self._another_survey(amended_from=self.template.name)
		self.assertEqual(self._shown(second.name)[:2], ["MW-LABEL", "MW-POT"])
		self.assertEqual(get_translations(second.name, "mwr")["sections"][0]["translated_title"], "MW-SECTION")

		save_template_field_translations(
			second.name, "mwr", [{"context": "Q_CRAFT_CATEGORY", "source_text": "Pottery", "translated_text": "MW-NEW"}]
		)
		self.assertEqual(self._shown(second.name)[1], "MW-NEW")
		self.assertEqual(self._shown(self.template.name)[1], "MW-POT")

	def test_a_renamed_survey_keeps_its_translations(self):
		self._save(("Q_CRAFT_CATEGORY", "Primary craft category", "MW-LABEL"))
		name = frappe.rename_doc("OmniQuery Template", self.template.name, f"{self.template.name}-R", force=True)
		self.assertEqual(get_translations(name, "mwr")["questions"][1]["translated_label"], "MW-LABEL")

	def test_a_new_version_of_a_library_question_keeps_its_translations(self):
		library = self._library_question()
		library.submit()
		save_wording("OmniQuery Question", library.name, "mwr", {"Pottery": "LIB-POT"})
		second = frappe.copy_doc(library)
		second.update({"docstatus": 0, "status": "Draft", "amended_from": library.name})
		second.insert(ignore_permissions=True)
		texts = {t["source_text"]: t["translated_text"] for t in get_wording("OmniQuery Question", second.name, "mwr")["texts"]}
		self.assertEqual(texts["Pottery"], "LIB-POT")

	def test_a_published_survey_keeps_the_library_question_that_a_newer_version_replaces(self):
		library = self._library_question()
		library.submit()
		other = self._another_survey()
		other.questions[1].question = library.name
		other.save(ignore_permissions=True)
		save_wording("OmniQuery Question", library.name, "mwr", {"Primary craft category": "LIB-LABEL"})
		other.reload()
		other.submit()

		second = frappe.copy_doc(library)
		second.update({"docstatus": 0, "amended_from": library.name, "label_en": "Main craft"})
		second.insert(ignore_permissions=True)
		status = lambda: [frappe.db.get_value("OmniQuery Question", name, "status") for name in (library.name, second.name)]
		self.assertEqual(status(), ["Active", "Draft"])
		second.submit()
		self.assertEqual(status(), ["Inactive", "Active"])
		self.assertEqual((second.question_code, second.question_version), (library.question_code, 2))

		save_wording("OmniQuery Question", second.name, "mwr", {"Main craft": "NEW-LABEL"})
		other.reload()
		self.assertEqual(other.questions[1].question, library.name)
		self.assertEqual(self._shown(other.name)[0], "LIB-LABEL")

	def test_translations_kept_under_a_bare_code_still_show_after_the_update(self):
		library = self._library_question()
		other = self._another_survey()
		other.questions[1].question = library.name
		other.save(ignore_permissions=True)
		for text, wording in (("Primary craft category", "OLD-LABEL"), ("Pottery", "OLD-POT")):
			frappe.get_doc({
				"doctype": "Translation", "language": "mwr", "source_text": text,
				"translated_text": wording, "context": "Q_CRAFT_CATEGORY",
			}).insert(ignore_permissions=True)
		for _run in range(2):
			translations_stay_with_their_survey.execute()
		self.assertEqual(get_translations(self.template.name, "mwr")["questions"][1]["translated_label"], "OLD-LABEL")
		# the library question holds it for the survey that asks it
		self.assertEqual(get_translations(other.name, "mwr")["questions"][1]["translated_label"], None)
		for survey in (self.template.name, other.name):
			refresh_translations(frappe.get_doc("OmniQuery Template", survey))
			self.assertEqual(self._shown(survey)[:2], ["OLD-LABEL", "OLD-POT"])

	def test_the_unit_of_a_number_is_translated_with_its_question(self):
		survey = self._another_survey()
		survey.questions[0].validation_rules_json = json.dumps({"min": 0, "max": 200, "unit": "litres"})
		survey.save(ignore_permissions=True)
		code = survey.questions[0].question_code
		self.assertEqual(get_translations(survey.name, "mwr")["questions"][0]["unit"], "litres")
		save_template_field_translations(survey.name, "mwr", [{"source_text": "litres", "translated_text": "LITAR", "context": code}])
		self.assertEqual(get_translations(survey.name, "mwr")["questions"][0]["translated_unit"], "LITAR")
		schema = json.loads(frappe.db.get_value("OmniQuery Template", survey.name, "compiled_schema_json"))
		self.assertEqual(schema["questions"][0]["validation_rules"]["unit_translations"]["mwr"], "LITAR")

	def test_the_unit_of_a_library_question_is_translated_in_the_library(self):
		library = self._library_question()
		library.db_set("validation_rules_json", json.dumps({"min": 0, "unit": "litres"}))
		survey = self._another_survey()
		survey.questions[1].question = library.name
		survey.save(ignore_permissions=True)
		save_wording("OmniQuery Question", library.name, "mwr", {"litres": "LITAR"})
		schema = json.loads(frappe.db.get_value("OmniQuery Template", survey.name, "compiled_schema_json"))
		self.assertEqual(schema["questions"][1]["validation_rules"]["unit_translations"]["mwr"], "LITAR")

	def test_a_renamed_choice_list_keeps_its_translations(self):
		choices = frappe.get_doc({
			"doctype": "OmniQuery Option Set",
			"set_name": "Test Crafts To Rename",
			"scope": "Platform",
			"options": [{"label_text": "Pottery"}],
		}).insert(ignore_permissions=True)
		save_wording("OmniQuery Option Set", choices.name, "mwr", {"Pottery": "SET-POT"})
		name = frappe.rename_doc("OmniQuery Option Set", choices.name, f"{choices.name}-R", force=True)
		self.addCleanup(
			delete_test_docs,
			[("OmniQuery Option Set", {"name": name}), ("Translation", {"context": ["like", f"Option Set: {choices.name}%"]})],
		)
		self.assertEqual(get_wording("OmniQuery Option Set", name, "mwr")["texts"][0]["translated_text"], "SET-POT")

	def _reworded(self, doc):
		"""What the form is told after this save: [(language, earlier words, words now, translation)]."""
		doc.save(ignore_permissions=True)
		run_onload(doc)
		rows = doc.get_onload().get("reworded") or []
		return [(row["language"], row["earlier"], row["source_text"], row["translated_text"]) for row in rows]

	def _translated_draft(self, translations):
		"""A survey that is still being written, with {(question code, text): its Marwari}."""
		survey = self._another_survey()
		rows = [{"context": code, "source_text": text, "translated_text": words} for (code, text), words in translations.items()]
		save_template_field_translations(survey.name, "mwr", rows)
		survey.reload()
		return survey

	def test_a_reworded_text_offers_its_translation_again(self):
		title = "Artisan Background & Profile"
		survey = self._translated_draft({
			("", title): "MW-SECTION", ("Q_CRAFT_CATEGORY", "Primary craft category"): "MW-LABEL",
		})
		survey.sections[0].section_title = "About the Artisan"
		survey.questions[0].label_en = "Years in the craft?"
		survey.questions[1].label_en = "Main craft"
		self.assertEqual(
			self._reworded(survey),
			[("mwr", title, "About the Artisan", "MW-SECTION"), ("mwr", "Primary craft category", "Main craft", "MW-LABEL")],
			"a question without a translation is not asked about",
		)
		self.assertEqual(self._shown(survey.name)[0], "Main craft", "only the author knows whether it still fits")
		self.assertEqual(self._reworded(survey), [], "asked once")

	def test_a_translation_made_for_the_new_words_is_left_alone(self):
		survey = self._translated_draft({("Q_CRAFT_CATEGORY", "Primary craft category"): "MW-LABEL"})
		frappe.get_doc({
			"doctype": "Translation", "language": "mwr", "source_text": "Main craft", "translated_text": "MW-MAIN",
			"context": survey_context(survey.name, "Q_CRAFT_CATEGORY"),
		}).insert(ignore_permissions=True)
		survey.questions[1].label_en = "Main craft"
		self.assertEqual(self._reworded(survey), [])
		self.assertEqual(self._shown(survey.name)[0], "MW-MAIN")

	def test_a_choice_reworded_in_a_draft_offers_its_translation_but_a_moved_one_does_not(self):
		survey = self._translated_draft({("Q_CRAFT_CATEGORY", "Pottery"): "MW-POT"})
		row = survey.questions[1]
		row.options_json = json.dumps(["Weaving", "Pottery", "Wood carving"])
		self.assertEqual(self._reworded(survey), [])
		row = survey.questions[1]
		row.options_json = json.dumps(["Weaving", "Clay pots", "Wood carving"])
		self.assertEqual(self._reworded(survey), [("mwr", "Pottery", "Clay pots", "MW-POT")])

	def test_a_question_reworded_before_the_first_save_of_a_new_version_offers_its_translation(self):
		self._save(("Q_CRAFT_CATEGORY", "Primary craft category", "MW-LABEL"))
		version = frappe.copy_doc(self.template)
		version.update({"docstatus": 0, "status": "Draft", "amended_from": self.template.name})
		version.questions[1].label_en = "Main craft"
		self.assertEqual(self._reworded(version), [("mwr", "Primary craft category", "Main craft", "MW-LABEL")])

	def test_a_reworded_library_question_offers_its_translation(self):
		library = self._library_question()
		save_wording("OmniQuery Question", library.name, "mwr", {"Primary craft category": "LIB-LABEL"})
		library.label_en = "Main craft"
		self.assertEqual(self._reworded(library), [("mwr", "Primary craft category", "Main craft", "LIB-LABEL")])
		library.submit()
		save_wording("OmniQuery Question", library.name, "mwr", {"Main craft": "LIB-MAIN"})
		version = frappe.copy_doc(library)
		version.update({"docstatus": 0, "status": "Draft", "amended_from": library.name, "label_en": "Craft"})
		self.assertEqual(self._reworded(version), [("mwr", "Main craft", "Craft", "LIB-MAIN")])

	def test_other_wording_for_a_library_question_offers_the_librarys_translation(self):
		library = self._library_question()
		save_wording("OmniQuery Question", library.name, "mwr", {"Primary craft category": "LIB-LABEL"})
		survey = self._another_survey()
		survey.questions[1].question = library.name
		survey.save(ignore_permissions=True)
		survey.questions[1].custom_label_override = "Main craft"
		self.assertEqual(self._reworded(survey), [("mwr", "Primary craft category", "Main craft", "LIB-LABEL")])

	def test_a_choice_changed_in_a_new_version_is_left_to_the_question_about_its_name(self):
		self._save(("Q_CRAFT_CATEGORY", "Pottery", "MW-POT"))
		version = self._another_survey(amended_from=self.template.name)
		version.questions[1].options_json = json.dumps(["Glass", "Weaving", "Wood carving"])
		self.assertEqual(self._reworded(version), [])

	def _next_version(self, survey, **renamed):
		"""A new version whose craft choices are called something else: _next_version(survey, Pottery="Clay Pots")."""
		survey = frappe.get_doc("OmniQuery Template", survey)
		if survey.docstatus == 0:
			survey.submit()
		version = frappe.copy_doc(survey)
		version.update({"docstatus": 0, "status": "Draft", "amended_from": survey.name})
		version.insert(ignore_permissions=True)
		row = version.questions[1]
		known = json.loads(row.renamed_choices or "{}")
		row.options_json = json.dumps([renamed.get(words, words) for words in parse_choices(row.options_json)])
		row.renamed_choices = json.dumps(known | {new: known.get(old, old) for old, new in renamed.items()})
		return version.save(ignore_permissions=True)

	def _crafts(self, survey):
		"""{answer kept: what people read in English} of the craft question."""
		schema = json.loads(frappe.db.get_value("OmniQuery Template", survey, "compiled_schema_json"))
		question = next(q for q in schema["questions"] if q["question_code"] == "Q_CRAFT_CATEGORY")
		words = question["options_translations"].get("en", question["options"])
		return dict(zip(question["options"], words, strict=True))

	def test_a_renamed_choice_keeps_its_answer_through_every_version(self):
		second = self._next_version(self.template.name, Pottery="Clay Pots")
		expected = {"Pottery": "Clay Pots", "Weaving": "Weaving", "Wood carving": "Wood carving"}
		self.assertEqual(self._crafts(second.name), expected)
		third = self._next_version(second.name, **{"Clay Pots": "Clay Work"})
		self.assertEqual(self._crafts(third.name), expected | {"Pottery": "Clay Work"})

	def test_a_renamed_choice_takes_its_translation_along_once(self):
		self._save(("Q_CRAFT_CATEGORY", "Pottery", "MW-POT"))
		second = self._next_version(self.template.name, Pottery="Clay Pots")
		self.assertEqual(self._shown(second.name)[1], "MW-POT")
		# taken away on purpose: saving again does not bring it back
		save_template_field_translations(
			second.name, "mwr", [{"context": "Q_CRAFT_CATEGORY", "source_text": "Clay Pots", "translated_text": ""}]
		)
		second.reload()
		second.save(ignore_permissions=True)
		self.assertEqual(self._shown(second.name)[1], "Clay Pots")
		self.assertEqual(self._shown(self.template.name)[1], "MW-POT")

	def test_two_choices_cannot_be_kept_as_the_same_answer(self):
		second = self._next_version(self.template.name, Pottery="Clay Pots")
		row = second.questions[1]
		row.options_json = json.dumps([*parse_choices(row.options_json), "Pottery"])
		with self.assertRaisesRegex(frappe.ValidationError, "same answer"):
			second.save(ignore_permissions=True)

	def test_a_question_asked_after_a_renamed_choice_still_finds_the_answer(self):
		second = self._next_version(self.template.name, Pottery="Clay Pots")
		second.append("questions", {
			"section_code": second.questions[1].section_code,
			"question_code": "Q_POTS_SOLD",
			"label_en": "Pots sold last month",
			"field_type": "Integer",
			"ask_if_question": "Q_CRAFT_CATEGORY",
			"ask_if_answer": "Clay Pots",
		})
		second.questions[1].update({"field_type": "Multiple Choice (Checkbox)", "stands_alone": "Clay Pots"})
		second.save(ignore_permissions=True)
		self.assertEqual(second.questions[1].stands_alone, "Pottery")
		self.assertEqual(second.questions[-1].ask_if_answer, "Pottery")
		second.submit()
		self.assertEqual(second.status, "Published")

	def test_a_renamed_option_of_a_choice_list_keeps_its_translation_in_its_surveys(self):
		choices = frappe.get_doc({
			"doctype": "OmniQuery Option Set",
			"set_name": "Test Crafts Relabelled",
			"scope": "Platform",
			"options": [{"label_text": "Pottery"}, {"label_text": "Weaving"}],
		}).insert(ignore_permissions=True)
		self.addCleanup(
			delete_test_docs,
			[("OmniQuery Option Set", {"name": choices.name}), ("Translation", {"context": f"Option Set: {choices.name}"})],
		)
		save_wording("OmniQuery Option Set", choices.name, "mwr", {"Pottery": "SET-POT"})
		library = self._library_question()
		library.update({"options_set": choices.name, "options_json": None})
		library.save(ignore_permissions=True)
		survey = self._another_survey()
		survey.questions[1].update({"question": library.name, "options_json": None})
		survey.save(ignore_permissions=True)
		answer = choices.options[0].option_code
		choices.reload()
		choices.options[0].label_text = "Clay Pots"
		choices.save(ignore_permissions=True)
		self.assertEqual(self._crafts(survey.name)[answer], "Clay Pots")
		self.assertEqual(self._shown(survey.name)[1], "SET-POT")

	def test_a_section_description_is_translated_like_its_title(self):
		survey = self._another_survey()
		survey.sections[0].description = "Ask the oldest artisan"
		survey.save(ignore_permissions=True)
		save_template_field_translations(
			survey.name, "mwr",
			[{"context": survey.name, "source_text": "Ask the oldest artisan", "translated_text": "MW-ABOUT"}],
		)
		self.assertEqual(get_translations(survey.name, "mwr")["sections"][0]["translated_description"], "MW-ABOUT")
		schema = json.loads(frappe.db.get_value("OmniQuery Template", survey.name, "compiled_schema_json"))
		self.assertEqual(schema["sections"][0]["description_translations"]["mwr"], "MW-ABOUT")

	def test_progress_counts_what_is_still_in_english(self):
		def marwari():
			return next(row for row in get_translation_progress(self.template.name) if row["code"] == "mwr")

		before = marwari()
		self._save(("Q_CRAFT_CATEGORY", "Pottery", "MW-POT"))
		self.assertEqual(marwari(), before | {"missing": before["missing"] - 1})
		self.assertNotIn("en", [row["code"] for row in get_translation_progress(self.template.name)])

	def test_a_language_is_found_by_the_name_people_use(self):
		for name, code in (("bengali", "bn"), ("Bangla", "bn"), ("hindi", "hi")):
			self.assertIn(code, [row[0] for row in search_languages("Language", name, "name", 0, 20)], name)

	def tearDown(self):
		self._delete_test_docs()
		frappe.db.commit()

	def _delete_test_docs(self):
		templates = frappe.get_all("OmniQuery Template", {"title": self.template_title}, pluck="name")
		library = frappe.get_all("OmniQuery Question", {"question_code": ["in", QUESTION_CODES]}, pluck="name")
		delete_test_docs([
			("OmniQuery Template", {"title": self.template_title}),
			*[("OmniQuery Question", {"survey_template": template}) for template in templates],
			("OmniQuery Question", {"question_code": ["in", QUESTION_CODES]}),
			("OmniQuery Project", {"project_name": "Rajasthan Handicrafts 2026"}),
			("Translation", {"context": ["in", QUESTION_CODES]}),
			*[("Translation", {"context": ["like", f"{template}%"]}) for template in templates],
			*[("Translation", {"context": library_context(name)}) for name in library],
		])
