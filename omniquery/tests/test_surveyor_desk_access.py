# Copyright (c) 2026, OmmNoMi Automation LLP and contributors
# For license information, please see license.txt

"""Issue #53: a field surveyor's Desk shows no authoring or admin tools.

Surveyors (OmniQuery User) work in the PWA. The OmniQuery Desk app (workspace, desktop icon,
Apps screen entry) belongs to DESK_APP_ROLES, and the sidebar shows each user only what they can
read, as Frappe resolves it.
"""

import json

import frappe
from frappe.boot import get_module_sidebars
from frappe.desk.doctype.desktop_icon.desktop_icon import get_desktop_icons
from frappe.desk.doctype.sidebar.sidebar import resolve_sidebar
from frappe.tests.utils import FrappeTestCase

from omniquery.install import ensure_desktop_icons
from omniquery.permissions import DESK_APP_ROLES, can_open_desk_app
from omniquery.tests.utils import delete_test_docs

SURVEYOR, ANALYST, VIEWER = (f"{name}_issue53@ommnomi.test" for name in ("surveyor", "analyst", "viewer"))
ROLES = {SURVEYOR: "OmniQuery User", ANALYST: "OmniQuery Analyst", VIEWER: "OmniQuery Viewer"}
AUTHORING_AND_ADMIN = {"OmniQuery Question", "OmniQuery Option Set", "OmniQuery Settings", "User", "Role"}
SURVEYOR_ICON, OFFICE_ICON = "OmniQuery", "OmniQuery Office"
SHIPPED_ROLE_FILES = ("desktop_icon/omniquery_office.json", "omniquery/workspace/omniquery/omniquery.json")


class TestIssue53SurveyorDeskAccess(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		frappe.set_user("Administrator")
		_cleanup()
		for user, role in ROLES.items():
			frappe.get_doc({
				"doctype": "User", "email": user, "first_name": user.split("@")[0], "send_welcome_email": 0,
				"roles": [{"role": "Desk User"}, {"role": role}],
			}).insert(ignore_permissions=True)
		frappe.db.commit()

	@classmethod
	def tearDownClass(cls):
		frappe.set_user("Administrator")
		_cleanup()
		frappe.db.commit()
		super().tearDownClass()

	def tearDown(self):
		frappe.set_user("Administrator")

	def test_surveyor_sidebar_has_no_authoring_or_admin_links(self):
		links = _sidebar_links(SURVEYOR)
		self.assertEqual(links & AUTHORING_AND_ADMIN, set())
		self.assertNotIn(("Workspace", "OmniQuery"), _sidebar_items(SURVEYOR))
		self.assertIn("OmniQuery Response", links)

	def test_analyst_sidebar_keeps_the_question_bank_and_home(self):
		links = _sidebar_links(ANALYST)
		self.assertTrue({"OmniQuery Question", "OmniQuery Option Set", "OmniQuery Response"} <= links)
		self.assertIn(("Workspace", "OmniQuery"), _sidebar_items(ANALYST))

	def test_surveyor_gets_no_office_icon_or_apps_entry(self):
		self.assertNotIn(OFFICE_ICON, _desktop_icons(SURVEYOR))
		_as(SURVEYOR)
		self.assertFalse(can_open_desk_app())

	def test_surveyor_gets_an_icon_that_opens_the_pwa(self):
		icon = _desktop_icons(SURVEYOR)[SURVEYOR_ICON]
		# the Desktop opens `link` only for an External icon
		self.assertEqual((icon.link_type, icon.link), ("External", "/omniquery"))
		for user in (ANALYST, VIEWER):
			self.assertNotIn(SURVEYOR_ICON, _desktop_icons(user), user)

	def test_migrate_turns_the_old_office_icon_into_the_surveyor_one(self):
		# before the rename the office icon was "OmniQuery", saved at each migrate and so newer than our file
		old = frappe.get_doc("Desktop Icon", OFFICE_ICON).as_dict()
		frappe.db.set_value("Desktop Icon", SURVEYOR_ICON, {
			"link_type": old.link_type, "link": None, "modified": "2099-01-01 00:00:00",
		}, update_modified=False)
		frappe.db.delete("Has Role", {"parenttype": "Desktop Icon", "parent": SURVEYOR_ICON})
		ensure_desktop_icons()
		self.assertEqual(_desktop_icons(SURVEYOR)[SURVEYOR_ICON].link, "/omniquery")
		self.assertNotIn(SURVEYOR_ICON, _desktop_icons(ANALYST))

	def test_analyst_and_viewer_open_the_desk_app(self):
		for user in (ANALYST, VIEWER):
			self.assertIn(OFFICE_ICON, _desktop_icons(user), user)
			_as(user)
			self.assertTrue(can_open_desk_app(), user)
			self.assertTrue(frappe.has_permission("Workspace", "read", "OmniQuery"), user)

	def test_only_analysts_and_up_read_the_question_bank(self):
		for user, expected in ((SURVEYOR, False), (ANALYST, True), (VIEWER, False)):
			_as(user)
			for doctype in ("OmniQuery Question", "OmniQuery Option Set"):
				self.assertEqual(bool(frappe.has_permission(doctype, "read")), expected, (user, doctype))
		_as(SURVEYOR)
		self.assertTrue(frappe.has_permission("OmniQuery Response", "read"))
		self.assertFalse(frappe.has_permission("OmniQuery Settings", "read"))

	def test_shipped_files_and_site_carry_the_one_role_list(self):
		expected = set(DESK_APP_ROLES)
		for path in SHIPPED_ROLE_FILES:
			with open(frappe.get_app_path("omniquery", path)) as f:
				self.assertEqual({r["role"] for r in json.load(f)["roles"]}, expected, path)
		for doctype, name in (("Workspace", "OmniQuery"), ("Desktop Icon", OFFICE_ICON)):
			self.assertEqual({r.role for r in frappe.get_doc(doctype, name).roles}, expected, doctype)
		self.assertNotIn("OmniQuery User", expected)


def _as(user):
	# Frappe request-caches the permitted workspaces, and a test switches users inside one request
	frappe.set_user(user)
	frappe.local.request_cache.clear()


def _resolved_items(user):
	_as(user)
	resolved = resolve_sidebar("OmniQuery", user)
	return resolved.items if resolved else []


def _sidebar_items(user):
	return [(i.get("link_type"), i.get("link_to")) for i in _resolved_items(user)]


def _sidebar_links(user):
	return {link_to for link_type, link_to in _sidebar_items(user) if link_type == "DocType"}


def _desktop_icons(user):
	_as(user)
	frappe.cache.delete_key("desktop_icons")
	icons = get_desktop_icons(user, frappe._dict(module_sidebars=get_module_sidebars()))
	return {icon.label: icon for icon in icons}


def _cleanup():
	delete_test_docs([("User", {"name": ["in", list(ROLES)]})])
