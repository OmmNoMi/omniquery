import unittest

import frappe

from omniquery.permissions import (
	MEMBER_ROLE_GRANTS,
	REVIEWER_ROLE,
	SUPER_ROLES,
	SYNCED_ROLES,
	get_template_query_conditions,
	has_template_permission,
)


MEMBER_ONLY = "member_only_perm@ommnomi.test"


class TestPermissions(unittest.TestCase):
	def setUp(self):
		self._cleanup_test_records()
		self._create_test_users()
		self._create_test_projects()

	def tearDown(self):
		self._cleanup_test_records()

	def _cleanup_test_records(self):
		for t in frappe.get_all("OmniQuery Template", filters={"title": ["like", "Perm Test Template%"]}, pluck="name"):
			doc = frappe.get_doc("OmniQuery Template", t)
			if doc.docstatus == 1:
				doc.cancel()
			frappe.delete_doc("OmniQuery Template", t, force=True, ignore_permissions=True)
		for p in ("PROJ-Alpha Study", "PROJ-Beta Study"):
			if frappe.db.exists("OmniQuery Project", p):
				frappe.delete_doc("OmniQuery Project", p, force=True, ignore_permissions=True)
		for u in ("admin_alpha@ommnomi.test", "analyst_beta@ommnomi.test", "outsider@ommnomi.test", "surveyor_perm@ommnomi.test", MEMBER_ONLY):
			if frappe.db.exists("User", u):
				frappe.delete_doc("User", u, force=True, ignore_permissions=True)
		frappe.db.commit()

	def _create_test_users(self):
		for email in ("admin_alpha@ommnomi.test", "analyst_beta@ommnomi.test", "outsider@ommnomi.test"):
			if not frappe.db.exists("User", email):
				frappe.get_doc({
					"doctype": "User",
					"email": email,
					"first_name": email.split("@")[0],
					"roles": [{"role": "OmniQuery Manager"}],
				}).insert(ignore_permissions=True)

		# issue #48's persona: a project member with no site-wide OmniQuery role
		frappe.get_doc({"doctype": "User", "email": MEMBER_ONLY, "first_name": "member_only"}).insert(ignore_permissions=True)

		if not frappe.db.exists("User", "surveyor_perm@ommnomi.test"):
			frappe.get_doc({
				"doctype": "User",
				"email": "surveyor_perm@ommnomi.test",
				"first_name": "surveyor_perm",
				"roles": [{"role": "OmniQuery User"}],
			}).insert(ignore_permissions=True)

	def _create_test_projects(self):
		frappe.get_doc({
			"doctype": "OmniQuery Project",
			"project_name": "Alpha Study",
			"grantor_organization": "Alpha Grantor",
			"status": "Active",
			"members": [{"user": "admin_alpha@ommnomi.test", "project_role": "Project Admin"}],
		}).insert(ignore_permissions=True)

		frappe.get_doc({
			"doctype": "OmniQuery Project",
			"project_name": "Beta Study",
			"grantor_organization": "Beta Grantor",
			"status": "Active",
			"members": [
				{"user": "analyst_beta@ommnomi.test", "project_role": "Project Analyst"},
				{"user": MEMBER_ONLY, "project_role": "Project Analyst"},
			],
		}).insert(ignore_permissions=True)

	def _make_template(self, title: str, project: str, is_public: int = 0, **extra):
		return frappe.get_doc({
			**extra,
			"doctype": "OmniQuery Template",
			"title": title,
			"project": project,
			"version": 1,
			"is_public": is_public,
			"status": "Draft",
			"sections": [{"section_code": "SEC_1", "section_title": "Section 1", "display_order": 1}],
			"questions": [{"section_code": "SEC_1", "question_code": "q1", "label_en": "Q1", "is_mandatory": 1}],
		}).insert(ignore_permissions=True)

	def test_member_template_list_runs_and_shows_only_their_and_public_templates(self):
		# Regression (#48): the IN list was quoted twice, so this get_list raised MariaDB 1064
		self._make_template("Perm Test Template Beta", "PROJ-Beta Study")
		self._make_template("Perm Test Template Alpha", "PROJ-Alpha Study")
		self._make_template("Perm Test Template Public", "PROJ-Alpha Study", is_public=1)
		self._make_template("Perm Test Template Citizen", "PROJ-Alpha Study", is_public_citizen_link=1)
		try:
			frappe.set_user(MEMBER_ONLY)
			titles = set(frappe.get_list("OmniQuery Template", filters={"title": ["like", "Perm Test Template%"]}, pluck="title"))
		finally:
			frappe.set_user("Administrator")
		self.assertEqual(titles, {"Perm Test Template Beta", "Perm Test Template Public", "Perm Test Template Citizen"})

	def test_manager_creates_a_template_and_a_plain_member_cannot(self):
		# Regression (#48): the hook denied create, and Frappe checks it on insert, not in has_permission(doctype)
		try:
			frappe.set_user("outsider@ommnomi.test")  # OmniQuery Manager, member of no project
			self.assertEqual(self._insert_as_session_user("Perm Test Template Manager", "PROJ-Alpha Study"), "outsider@ommnomi.test")
			frappe.set_user(MEMBER_ONLY)
			self.assertRaises(frappe.PermissionError, self._insert_as_session_user, "Perm Test Template Member", "PROJ-Beta Study")
		finally:
			frappe.set_user("Administrator")

	def _insert_as_session_user(self, title: str, project: str) -> str:
		return frappe.get_doc({
			"doctype": "OmniQuery Template", "title": title, "project": project, "version": 1, "status": "Draft",
		}).insert().owner

	def test_super_user_bypass(self):
		tmpl = self._make_template("Perm Test Template Alpha", "PROJ-Alpha Study")
		self.assertTrue(has_template_permission(tmpl, "read", "Administrator"))
		self.assertTrue(has_template_permission(tmpl, "write", "Administrator"))

	def test_project_admin_can_read_and_write(self):
		tmpl = self._make_template("Perm Test Template Alpha", "PROJ-Alpha Study")
		self.assertTrue(has_template_permission(tmpl, "read", "admin_alpha@ommnomi.test"))
		self.assertTrue(has_template_permission(tmpl, "write", "admin_alpha@ommnomi.test"))

	def test_project_analyst_can_read_but_not_write(self):
		tmpl = self._make_template("Perm Test Template Beta", "PROJ-Beta Study")
		self.assertTrue(has_template_permission(tmpl, "read", "analyst_beta@ommnomi.test"))
		self.assertFalse(has_template_permission(tmpl, "write", "analyst_beta@ommnomi.test"))

	def test_outsider_cannot_access_private_template(self):
		tmpl = self._make_template("Perm Test Template Alpha", "PROJ-Alpha Study", is_public=0)
		self.assertFalse(has_template_permission(tmpl, "read", "outsider@ommnomi.test"))
		self.assertFalse(has_template_permission(tmpl, "write", "outsider@ommnomi.test"))

	def test_outsider_can_read_public_template(self):
		tmpl = self._make_template("Perm Test Template Public", "PROJ-Alpha Study", is_public=1)
		self.assertTrue(has_template_permission(tmpl, "read", "outsider@ommnomi.test"))
		self.assertFalse(has_template_permission(tmpl, "write", "outsider@ommnomi.test"))

	def test_query_conditions_filtering(self):
		cond = get_template_query_conditions("admin_alpha@ommnomi.test")
		self.assertIn("PROJ-Alpha Study", cond)
		super_cond = get_template_query_conditions("Administrator")
		self.assertEqual(super_cond, "")

	def test_every_role_below_the_site_wide_ones_is_scoped(self):
		# Invariant (PR #63 review, workspaces): a DocPerm reaches the whole site. Any other role that gets
		# one needs both hooks, the list's and the document's, or it sees another workspace's records.
		site_wide_roles = SUPER_ROLES | {REVIEWER_ROLE}
		hooked = set(frappe.get_hooks("has_permission")) & set(frappe.get_hooks("permission_query_conditions"))
		for doctype in frappe.get_all("DocType", {"module": "OmniQuery", "istable": 0}, pluck="name"):
			scoped = {perm.role for perm in frappe.get_meta(doctype).permissions} - site_wide_roles
			if scoped:
				self.assertIn(doctype, hooked, f"{doctype}: {scoped} reach every workspace")

	def test_project_membership_roles_are_read_only(self):
		# Invariant (#62): a project role only ever reads; writing comes from a workspace or the site-wide roles
		writes = ("create", "write", "submit", "cancel", "amend", "delete", "import")
		for doctype in frappe.get_all("DocType", {"module": "OmniQuery"}, pluck="name"):
			for perm in frappe.get_meta(doctype).permissions:
				granted = [p for p in writes if perm.get(p)]
				if perm.role in MEMBER_ROLE_GRANTS.values():
					self.assertFalse(granted, f"{doctype}: membership role {perm.role!r} gets {granted}")

	def test_field_role_writes_only_its_own_responses(self):
		# Invariant (#62 review): any response writer below the site-wide reviewers is limited to the
		# rows it owns, or a surveyor could edit another surveyor's interview.
		reviewers = SUPER_ROLES | {REVIEWER_ROLE}
		for perm in frappe.get_meta("OmniQuery Response").permissions:
			if perm.role not in reviewers and (perm.write or perm.read):
				self.assertTrue(perm.if_owner or perm.role in SYNCED_ROLES, f"{perm.role!r} reads or writes every response")

	def test_public_roles_cannot_finalise_documents(self):
		# All and Guest cover every user, website users included: none may submit, cancel or amend
		for doctype in frappe.get_all("DocType", {"module": "OmniQuery", "is_submittable": 1}, pluck="name"):
			for perm in frappe.get_meta(doctype).permissions:
				granted = [p for p in ("submit", "cancel", "amend") if perm.get(p)]
				if perm.role in ("All", "Guest"):
					self.assertFalse(granted, f"{doctype}: role {perm.role!r} gets {granted}")

	def test_submittable_doctypes_can_be_amended(self):
		# migrate syncs a DocType JSON without make_amendable(), so the JSON itself must carry amended_from
		for doctype in frappe.get_all("DocType", {"module": "OmniQuery", "is_submittable": 1}, pluck="name"):
			field = frappe.get_meta(doctype).get_field("amended_from")
			self.assertTrue(field and field.options == doctype, f"{doctype} has no amended_from link to itself")

	def test_surveyor_negative_docperms(self):
		# Field Surveyor (OmniQuery User) must NOT be able to create Surveyors or export Responses
		self.assertFalse(frappe.has_permission("OmniQuery Surveyor", "create", user="surveyor_perm@ommnomi.test"))
		self.assertFalse(frappe.has_permission("OmniQuery Response", "export", user="surveyor_perm@ommnomi.test"))
