"""Question changes and survey wording follow the survey's own permissions, not just a role's."""

import frappe
from frappe.tests.utils import FrappeTestCase

from omniquery.api.survey import (
	get_available_languages,
	get_translations,
	save_template_field_translations,
)
from omniquery.omniquery.doctype.omniquery_question import omniquery_question
from omniquery.tests.utils import delete_test_docs

ADMIN_A, ADMIN_B, MANAGER = (f"{name}_wording@ommnomi.test" for name in ("admin_a", "admin_b", "manager"))
USERS = (ADMIN_A, ADMIN_B, MANAGER)
PROJECT, TITLE, CODE = "Test Wording Project", "Test Wording Survey", "Q_WORDING_TEST"
LABEL, SECTION, HINDI = "Wording test label", "Wording test section", "परीक्षण"
OTHER_CONTEXT = "Q_WORDING_ELSEWHERE"


class TestQuestionTranslationAccess(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		frappe.set_user("Administrator")
		_cleanup()
		for email in USERS:
			frappe.get_doc(
				{"doctype": "User", "email": email, "first_name": "Wording", "send_welcome_email": 0}
			).insert(ignore_permissions=True).add_roles("OmniQuery Manager")
		cls.template = {}
		for key, admin in (("A", ADMIN_A), ("B", ADMIN_B)):
			project = frappe.get_doc(
				{
					"doctype": "OmniQuery Project",
					"project_name": f"{PROJECT} {key}",
					"grantor_organization": "State Mission",
					"status": "Active",
					"members": [{"user": admin, "project_role": "Project Admin"}],
				}
			).insert(ignore_permissions=True)
			cls.template[key] = _make_template(f"{TITLE} {key}", project.name)
		frappe.db.commit()

	@classmethod
	def tearDownClass(cls):
		frappe.set_user("Administrator")
		_cleanup()
		frappe.db.commit()
		super().tearDownClass()

	def tearDown(self):
		frappe.set_user("Administrator")
		delete_test_docs([("Translation", {"source_text": ["in", [LABEL, SECTION]]})])

	def save(self, key, context=None):
		row = {"source_text": SECTION, "translated_text": HINDI, "context": context}
		return save_template_field_translations(self.template[key], "hi", [row])

	def test_branching_a_question_is_not_a_web_endpoint(self):
		"""It trusts its caller for the user and the permission, so no request may reach it."""
		self.assertNotIn(omniquery_question.branch_or_amend_question, frappe.whitelisted)

	def test_only_the_surveys_own_admins_translate_it(self):
		frappe.set_user(ADMIN_A)
		self.assertTrue(self.save("A")["success"])
		self.assertRaises(frappe.PermissionError, self.save, "B")
		frappe.set_user(MANAGER)
		self.assertRaises(frappe.PermissionError, self.save, "A")

	def test_a_translation_stays_inside_the_survey(self):
		frappe.set_user(ADMIN_A)
		for context in (OTHER_CONTEXT, self.template["B"]):
			with self.subTest(context=context):
				self.assertRaises(frappe.ValidationError, self.save, "A", context)
				self.assertFalse(frappe.db.exists("Translation", {"context": context, "source_text": SECTION}))

	def test_wording_of_a_private_survey_is_not_public(self):
		for user in ("Guest", ADMIN_B):
			with self.subTest(user=user):
				frappe.set_user(user)
				self.assertRaises(frappe.PermissionError, get_translations, self.template["A"], "hi")
		frappe.set_user(ADMIN_A)
		self.assertEqual([q["label"] for q in get_translations(self.template["A"], "hi")["questions"]], [LABEL])

	def test_translations_without_a_survey_leave_out_survey_wording(self):
		self.save("A")
		frappe.set_user("Guest")
		self.assertNotIn(SECTION, get_translations(None, "hi")["translations"])

	def test_languages_of_a_private_survey_read_like_an_unknown_one(self):
		frappe.set_user("Guest")
		self.assertEqual(
			get_available_languages(self.template["A"]), get_available_languages("No such survey")
		)


def _make_template(title, project):
	return (
		frappe.get_doc(
			{
				"doctype": "OmniQuery Template",
				"title": title,
				"project": project,
				"version": 1,
				"sections": [{"section_code": "SEC_1", "section_title": SECTION, "display_order": 1}],
				"questions": [
					{"section_code": "SEC_1", "question_code": CODE, "label_en": LABEL, "field_type": "Text"}
				],
			}
		)
		.insert(ignore_permissions=True)
		.name
	)


def _cleanup():
	templates = frappe.get_all("OmniQuery Template", {"title": ["like", f"{TITLE} %"]}, pluck="name")
	delete_test_docs(
		[
			("OmniQuery Template", {"title": ["like", f"{TITLE} %"]}),
			("OmniQuery Question", {"survey_template": ["in", templates or [""]]}),
			("OmniQuery Question", {"question_code": CODE}),
			("Translation", {"source_text": ["in", [LABEL, SECTION]]}),
			("OmniQuery Project", {"project_name": ["like", f"{PROJECT} %"]}),
			("User", {"name": ["in", list(USERS)]}),
		]
	)
