"""An interview the server refuses its sender reaches managers, and never changes the owner's records."""

import uuid

import frappe
from frappe.tests.utils import FrappeTestCase
from frappe.translate import get_translations_from_apps

from omniquery.api.sync import NO_ACCESS, STARTED_BY_ANOTHER, batch_push, sync_draft
from omniquery.tests.utils import delete_test_docs, sync_records_of

OWNER = "refused-owner@test.local"
OTHER = "refused-other@test.local"


class TestRefusedInterviews(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		frappe.set_user("Administrator")
		for user in (OWNER, OTHER):
			if not frappe.db.exists("User", user):
				frappe.get_doc({
					"doctype": "User", "email": user, "first_name": user.split("@")[0], "send_welcome_email": 0,
					"roles": [{"role": "OmniQuery User"}],
				}).insert(ignore_permissions=True)
		suffix = uuid.uuid4().hex[:6]
		cls.project = frappe.get_doc({
			"doctype": "OmniQuery Project", "project_name": f"Refused {suffix}", "status": "Active", "grantor_organization": "Test Grantor",
		}).insert(ignore_permissions=True).name
		template = frappe.get_doc({
			"doctype": "OmniQuery Template", "title": f"Refused {suffix}", "project": cls.project, "version": 1, "is_public_citizen_link": 1,
		}).insert(ignore_permissions=True)
		template.submit()
		cls.template = template.name
		frappe.db.commit()

	@classmethod
	def tearDownClass(cls):
		frappe.set_user("Administrator")
		delete_test_docs([
			*sync_records_of(cls.template),
			("OmniQuery Template", {"name": cls.template}),
			("OmniQuery Project", {"name": cls.project}),
			("OmniQuery Surveyor", {"user": ["in", [OWNER, OTHER]]}),
			("User", {"name": ["in", [OWNER, OTHER]]}),
		])
		frappe.db.commit()
		super().tearDownClass()

	def setUp(self):
		self.key = str(uuid.uuid4())

	def tearDown(self):
		frappe.set_user("Administrator")

	def payload(self, value):
		return {"idempotency_key": self.key, "survey_template": self.template, "items": [{"question_code": "q1", "value": value}]}

	def draft(self, user, value="Asha"):
		frappe.set_user(user)
		return sync_draft({"draft": self.payload(value)})

	def push(self, user, value="Asha"):
		frappe.set_user(user)
		return batch_push([self.payload(value)])["results"][0]

	def refusals(self):
		return frappe.get_all("OmniQuery Field Error Log", {"question_code": self.key}, ["surveyor", "error_message", "survey_template", "device_info"])

	def test_a_refused_draft_is_logged_once(self):
		self.assertEqual(self.draft(OWNER)["status"], "SUCCESS")
		self.assertEqual(self.refusals(), [])
		for value in ("Bina", "Bina D"):
			self.assertEqual(self.draft(OTHER, value), {"status": "REJECTED", "error": STARTED_BY_ANOTHER})
		self.push(OTHER, "Bina D")
		(row,) = self.refusals()
		self.assertEqual((row.surveyor, row.error_message, row.survey_template), (OTHER, STARTED_BY_ANOTHER, self.template))
		self.assertIn("Bina", row.device_info)

	def test_a_refused_submit_leaves_the_owners_records_alone(self):
		self.assertEqual(self.push(OWNER)["status"], "SUCCESS")
		fields = ["surveyor", "sync_status", "raw_payload", "error_message", "modified"]
		before = frappe.get_all("OmniQuery Sync Audit Log", {"idempotency_key": self.key}, fields)
		reply = self.push(OTHER, "Changed")
		self.assertEqual((reply["status"], reply["error"]), ("REJECTED", STARTED_BY_ANOTHER))
		self.assertEqual(frappe.get_all("OmniQuery Sync Audit Log", {"idempotency_key": self.key}, fields), before)
		self.assertEqual(len(self.refusals()), 1)

	def test_the_draft_goes_through_once_it_is_handed_over(self):
		name = self.draft(OWNER)["doc_name"]
		self.assertEqual(self.push(OTHER)["status"], "REJECTED")
		frappe.db.set_value("OmniQuery Response", name, "owner", OTHER)
		self.assertEqual(self.push(OTHER)["status"], "SUCCESS")

	def test_an_administrator_may_still_write_to_anyones_draft(self):
		self.draft(OWNER)
		self.assertEqual(self.draft("Administrator")["status"], "SUCCESS")

	def test_the_app_translates_the_reasons(self):
		hindi = get_translations_from_apps("hi", ["omniquery"])
		for reason in (STARTED_BY_ANOTHER, NO_ACCESS):
			self.assertIn(reason, hindi)
