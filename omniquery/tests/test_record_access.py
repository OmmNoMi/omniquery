"""Records about people are read only by the roles that need them, through Frappe's own checks."""

import json
from pathlib import Path

import frappe
from frappe.tests.utils import FrappeTestCase

from omniquery.api.respondent import get_manifest, register_respondent
from omniquery.tests.utils import delete_test_docs

OUTSIDER, SURVEYOR, MANAGER = (
	f"{name}_record_access@ommnomi.test" for name in ("outsider", "surveyor", "manager")
)
USERS = {OUTSIDER: [], SURVEYOR: ["OmniQuery User"], MANAGER: ["OmniQuery Manager"]}
UIDS = ("RECORD-ACCESS-1", "RECORD-ACCESS-2")
PEOPLE_DOCTYPES = (
	"OmniQuery Respondent",
	"OmniQuery Surveyor",
	"OmniQuery Supervisor Audit",
	"OmniQuery Sync Audit Log",
)
EVERYONE_ROLES = {"All", "Guest", "Desk User"}


class TestRecordAccess(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		frappe.set_user("Administrator")
		_cleanup()
		for email, roles in USERS.items():
			user = frappe.get_doc(
				{"doctype": "User", "email": email, "first_name": email.split("_")[0], "send_welcome_email": 0}
			)
			user.insert(ignore_permissions=True)
			if roles:
				user.add_roles(*roles)
		frappe.get_doc(
			{"doctype": "OmniQuery Respondent", "respondent_uid": UIDS[0], "primary_name": "Test Person"}
		).insert()
		frappe.db.commit()

	@classmethod
	def tearDownClass(cls):
		frappe.set_user("Administrator")
		_cleanup()
		frappe.db.commit()
		super().tearDownClass()

	def tearDown(self):
		frappe.set_user("Administrator")

	def test_no_doctype_is_open_to_every_login(self):
		"""Reads the shipped files, so a DocType added later is covered too."""
		open_doctypes = []
		for path in Path(frappe.get_app_path("omniquery")).glob("omniquery/doctype/*/*.json"):
			doctype = json.loads(path.read_text())
			roles = {row["role"] for row in doctype.get("permissions", [])}
			if roles & EVERYONE_ROLES:
				open_doctypes.append(doctype["name"])
		self.assertEqual(open_doctypes, [])

	def test_only_managers_reach_records_about_people(self):
		for doctype in PEOPLE_DOCTYPES:
			for user in (OUTSIDER, SURVEYOR):
				for ptype in ("read", "write", "create"):
					with self.subTest(doctype=doctype, user=user, ptype=ptype):
						self.assertFalse(frappe.has_permission(doctype, ptype, user=user))
		for doctype in PEOPLE_DOCTYPES[:3]:
			with self.subTest(doctype=doctype, user=MANAGER):
				self.assertTrue(frappe.has_permission(doctype, "read", user=MANAGER))

	def test_respondent_list_needs_permission(self):
		for user in (OUTSIDER, SURVEYOR):
			with self.subTest(user=user):
				frappe.set_user(user)
				self.assertRaises(frappe.PermissionError, get_manifest)
		frappe.set_user(MANAGER)
		self.assertIn(UIDS[0], [row.respondent_uid for row in get_manifest()["respondents"]])

	def test_registering_a_respondent_needs_permission(self):
		payload = {"respondent_uid": UIDS[1], "primary_name": "Second Person"}
		frappe.set_user(OUTSIDER)
		self.assertRaises(frappe.PermissionError, register_respondent, payload)
		frappe.set_user(MANAGER)
		self.assertEqual(register_respondent(payload)["respondent_uid"], UIDS[1])


def _cleanup():
	delete_test_docs(
		[
			("OmniQuery Respondent", {"respondent_uid": ["in", list(UIDS)]}),
			("User", {"name": ["in", list(USERS)]}),
		]
	)
