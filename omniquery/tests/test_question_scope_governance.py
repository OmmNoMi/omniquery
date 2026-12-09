import json
import unittest

import frappe
from omniquery.api.survey import save_template_field_translations
from omniquery.tests.utils import delete_test_docs
from omniquery.omniquery.doctype.omniquery_question.omniquery_question import (
	branch_or_amend_question,
	get_user_effective_scope,
)


class TestQuestionScopeGovernance(unittest.TestCase):
	def setUp(self):
		self.project_name = "PROJ-Scope Gov Test 2026"
		self.template_title_1 = "Scope Gov Test Survey v1"
		self.template_title_2 = "Scope Gov Test Survey v2"
		self.clean_up_test_data()

		# Create Test Project
		self.project = frappe.get_doc({
			"doctype": "OmniQuery Project",
			"project_name": "Scope Gov Test 2026",
			"grantor_organization": "Test Governance Council",
			"status": "Active",
		}).insert(ignore_permissions=True)

		# 1. Create a Platform-scoped active question
		self.platform_question = frappe.get_doc({
			"doctype": "OmniQuery Question",
			"question_code": "Q_SCOPE_TEST_PLATFORM",
			"label_en": "Platform Master Question Label",
			"scope": "Platform",
			"status": "Active",
			"docstatus": 1,
		}).insert(ignore_permissions=True)

		# 2. Create Template 1 referencing the Platform Question
		self.template_1 = frappe.get_doc({
			"doctype": "OmniQuery Template",
			"title": self.template_title_1,
			"project": self.project.name,
			"version": 1,
			"status": "Published",
			"docstatus": 1,
			"sections": [{"section_code": "SEC_1", "section_title": "Section 1", "display_order": 1}],
			"questions": [
				{
					"section_code": "SEC_1",
					"question_code": "Q_SCOPE_TEST_PLATFORM",
					"question": self.platform_question.name,
					"label_en": "Platform Master Question Label",
					"field_type": "Text",
				}
			],
		}).insert(ignore_permissions=True)

	def tearDown(self):
		self.clean_up_test_data()

	def clean_up_test_data(self):
		# a published test template and its survey-scoped question link to each other, so neither can be
		# cancelled first; cancel this test's own templates past that check, then delete through delete_doc
		# so their question rows go with them (#29)
		titles = [self.template_title_1, self.template_title_2]
		for name in frappe.get_all("OmniQuery Template", {"title": ["in", titles], "docstatus": 1}, pluck="name"):
			template = frappe.get_doc("OmniQuery Template", name)
			template.flags.ignore_links = True
			template.cancel()
		delete_test_docs([
			("OmniQuery Template", {"title": ["in", [self.template_title_1, self.template_title_2]]}),
			("OmniQuery Question", {"question_code": ["like", "Q_SCOPE_TEST_%"]}),
			("OmniQuery Project", {"project_name": "Scope Gov Test 2026"}),
			("Translation", {"context": ["like", "Q_SCOPE_TEST_%"]}),
		])
		frappe.db.commit()

	def test_upward_protection_lower_scope_copies_platform_question(self):
		"""
		Upward Protection: When a Survey-level user modifies a Platform-scoped question,
		it MUST NOT amend the Platform question. Instead, it copies down to Survey scope (v=1, amended_from=None).
		"""
		# Simulate a non-admin survey editor
		branched = branch_or_amend_question(
			source_question_name=self.platform_question.name,
			target_scope="Survey",
			survey_template=self.template_1.name,
			project=self.project.name,
			user="guest",  # lowest scope: Survey
		)

		self.assertNotEqual(branched.name, self.platform_question.name)
		self.assertEqual(branched.scope, "Survey")
		self.assertEqual(branched.question_version, 1)
		self.assertIsNone(branched.amended_from)
		self.assertEqual(branched.survey_template, self.template_1.name)
		self.assertEqual(branched.docstatus, 0)
		self.assertEqual(branched.status, "Draft")

		# Verify Platform master question remains untouched
		master = frappe.get_doc("OmniQuery Question", self.platform_question.name)
		self.assertEqual(master.docstatus, 1)
		self.assertEqual(master.question_version, 1)
		self.assertEqual(master.scope, "Platform")

	def test_downward_authority_upper_scope_amends_lower_question(self):
		"""
		Downward Authority: An upper-level user (Administrator / Platform Admin) modifying
		a submitted question amends it directly (v = prev + 1, amended_from = source).
		"""
		# Create an active survey-scoped question
		survey_q = frappe.get_doc({
			"doctype": "OmniQuery Question",
			"question_code": "Q_SCOPE_TEST_SURVEY",
			"label_en": "Survey Level Question",
			"scope": "Survey",
			"survey_template": self.template_1.name,
			"project": self.project.name,
			"status": "Active",
			"docstatus": 1,
		}).insert(ignore_permissions=True)

		amended = branch_or_amend_question(
			source_question_name=survey_q.name,
			target_scope="Survey",
			survey_template=self.template_1.name,
			project=self.project.name,
			user="Administrator",  # Platform level authority
		)

		self.assertNotEqual(amended.name, survey_q.name)
		self.assertEqual(amended.amended_from, survey_q.name)
		self.assertEqual(amended.question_version, 2)
		self.assertEqual(amended.docstatus, 0)
		self.assertEqual(amended.status, "Draft")
		self.assertEqual(amended.scope, "Survey")

	def test_immutable_historical_survey_isolation(self):
		"""
		Immutable Historical Survey Invariant:
		When Template 2 modifies/branches a question, older published Template 1
		must continue pointing to its original question version without retrospective mutation.
		"""
		# 1. Template 1 points to original Platform question
		t1_q_ref_before = frappe.db.get_value(
			"OmniQuery Template Question Reference",
			{"parent": self.template_1.name, "question_code": "Q_SCOPE_TEST_PLATFORM"},
			"question",
		)
		self.assertEqual(t1_q_ref_before, self.platform_question.name)

		# 2. Create Template 2 (Draft) in the same project referencing the same question code
		template_2 = frappe.get_doc({
			"doctype": "OmniQuery Template",
			"title": self.template_title_2,
			"project": self.project.name,
			"version": 1,
			"status": "Draft",
			"sections": [{"section_code": "SEC_1", "section_title": "Section 1", "display_order": 1}],
			"questions": [
				{
					"section_code": "SEC_1",
					"question_code": "Q_SCOPE_TEST_PLATFORM",
					"question": self.platform_question.name,
					"label_en": "Platform Master Question Label",
					"field_type": "Text",
				}
			],
		}).insert(ignore_permissions=True)

		# 3. Save a field-level translation for Template 2
		save_template_field_translations(
			template_name=template_2.name,
			language_code="hi",
			translations=[{
				"source_text": "Platform Master Question Label",
				"translated_text": "प्लेटफ़ॉर्म मास्टर प्रश्न लेबल",
				"context": "Q_SCOPE_TEST_PLATFORM",
			}],
		)

		# 4. Verify Template 2 was updated with the new branched/amended question
		template_2.reload()
		t2_q_ref = template_2.questions[0].question
		self.assertNotEqual(t2_q_ref, self.platform_question.name)

		# 5. CRUCIAL CHECK: Verify Template 1 was NOT mutated and still points to original Platform Question
		self.template_1.reload()
		t1_q_ref_after = self.template_1.questions[0].question
		self.assertEqual(t1_q_ref_after, self.platform_question.name)

	def test_template_submission_finalizes_linked_draft_questions(self):
		"""
		When an admin submits a draft survey template, all linked draft questions
		at Survey scope are automatically submitted into Active state (docstatus = 1).
		"""
		template_draft = frappe.get_doc({
			"doctype": "OmniQuery Template",
			"title": self.template_title_2,
			"project": self.project.name,
			"version": 1,
			"status": "Draft",
			"sections": [{"section_code": "SEC_1", "section_title": "Section 1", "display_order": 1}],
			"questions": [
				{
					"section_code": "SEC_1",
					"question_code": "Q_SCOPE_TEST_DRAFT",
					"label_en": "Draft Survey Question",
					"field_type": "Text",
				}
			],
		}).insert(ignore_permissions=True)

		# Create a draft question linked to it
		draft_q = frappe.get_doc({
			"doctype": "OmniQuery Question",
			"question_code": "Q_SCOPE_TEST_DRAFT",
			"label_en": "Draft Survey Question",
			"scope": "Survey",
			"survey_template": template_draft.name,
			"project": self.project.name,
			"status": "Draft",
			"docstatus": 0,
		}).insert(ignore_permissions=True)

		template_draft.questions[0].question = draft_q.name
		template_draft.save(ignore_permissions=True)

		# Submit the template
		template_draft.submit()

		# Verify linked question is now submitted
		draft_q.reload()
		self.assertEqual(draft_q.docstatus, 1)
		self.assertEqual(draft_q.status, "Active")
