"""Two customers on one site: a workspace role reaches its own workspace and nothing of the other.

Every assertion goes through frappe.get_list, frappe.has_permission, a document save or a
whitelisted method, so a missing DocPerm or an unwired hook fails here, not only a helper.
"""

import frappe
from frappe.tests.utils import FrappeTestCase

from omniquery.api.analytics import get_project_analytics
from omniquery.api.export import export_flattened_responses
from omniquery.api.respondent import register_respondent
from omniquery.api.sync import resolve_respondent, resolve_surveyor
from omniquery.omniquery.doctype.omniquery_response.omniquery_response import apply_response_workflow
from omniquery.services.idempotency import new_key
from omniquery.tests.utils import delete_test_docs, sync_records_of

ADMIN, MANAGER, MEMBER, DUAL, OTHER, SITE, FIELD_A, FIELD_B, NEWCOMER = (
	f"{name}_wsaccess@ommnomi.test"
	for name in ("admin", "manager", "member", "dual", "other", "site", "field_a", "field_b", "newcomer")
)
USERS = {
	ADMIN: [], MANAGER: [], MEMBER: [], DUAL: ["OmniQuery User"], OTHER: [], SITE: ["OmniQuery Manager"],
	FIELD_A: ["OmniQuery User"], FIELD_B: ["OmniQuery User"], NEWCOMER: [],
}
WORKSPACES = {
	"A": {ADMIN: "Workspace Admin", MANAGER: "Workspace Manager", MEMBER: "Workspace Member", DUAL: "Workspace Manager"},
	"B": {OTHER: "Workspace Admin"},
}
PROJECT_MEMBERS = {
	"A": {FIELD_A: "Project User"},
	"B": {FIELD_B: "Project User", DUAL: "Project Analyst"},
}
WORKSPACE_ROLE = "OmniQuery Workspace Manager"
RESPONSE = "OmniQuery Response"
# what a workspace manager may do with each kind of record in their own workspace
OWN_RIGHTS = {
	"OmniQuery Project": ("read", "write"),
	"OmniQuery Template": ("read", "write", "submit"),
	"OmniQuery Question": ("read", "write"),
	"OmniQuery Option Set": ("read", "write"),
	RESPONSE: ("read", "write", "submit", "export"),
	"OmniQuery Respondent": ("read", "write", "export"),
	"OmniQuery Surveyor": ("read", "write"),
	"OmniQuery Supervisor Audit": ("read", "write"),
	"OmniQuery Field Error Log": ("read",),
	"OmniQuery Workspace": ("read",),
}
EVERY_RIGHT = ("read", "write", "submit", "cancel", "delete", "export", "print", "email", "share", "report")


class TwoWorkspaces(FrappeTestCase):
	"""The two customers' records, for any test of what one may see of the other."""

	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		frappe.set_user("Administrator")
		_cleanup()
		for user, roles in USERS.items():
			_insert({"doctype": "User", "email": user, "first_name": user.split("@")[0], "send_welcome_email": 0,
				"roles": [{"role": role} for role in ["Desk User", *roles]]})
		cls.records = {key: _make_workspace_records(key) for key in WORKSPACES}
		cls.platform_question = _make_question("P", scope="Platform")
		frappe.db.commit()

	@classmethod
	def tearDownClass(cls):
		frappe.set_user("Administrator")
		_cleanup()
		frappe.db.commit()
		super().tearDownClass()

	def setUp(self):
		frappe.db.savepoint("workspace_access")

	def tearDown(self):
		self.as_user("Administrator")
		frappe.db.rollback(save_point="workspace_access")
		frappe.clear_cache()

	def as_user(self, user):
		frappe.set_user(user)
		frappe.local.request_cache.clear()


class TestWorkspaceAccess(TwoWorkspaces):
	def can(self, ptype, doctype, key, user):
		return frappe.has_permission(doctype, ptype, doc=frappe.get_doc(doctype, self.records[key][doctype]), user=user)

	def listed(self, doctype, user):
		self.as_user(user)
		try:
			return {key for key in WORKSPACES if self.records[key][doctype] in frappe.get_list(doctype, pluck="name", limit=0)}
		except frappe.PermissionError:
			return set()
		finally:
			self.as_user("Administrator")

	# the wall between two workspaces

	def test_managers_list_only_their_own_workspace(self):
		for doctype in OWN_RIGHTS:
			for user in (ADMIN, MANAGER):
				self.assertEqual(self.listed(doctype, user), {"A"}, f"{user} {doctype}")
			self.assertEqual(self.listed(doctype, OTHER), {"B"}, doctype)

	def test_managers_have_their_rights_inside_and_none_outside(self):
		for doctype, rights in OWN_RIGHTS.items():
			for user in (ADMIN, MANAGER):
				for ptype in rights:
					self.assertTrue(self.can(ptype, doctype, "A", user), f"{user} {ptype} {doctype}")
				for ptype in EVERY_RIGHT:
					self.assertFalse(self.can(ptype, doctype, "B", user), f"{user} {ptype} other {doctype}")

	def test_a_plain_member_reads_no_data(self):
		for doctype in OWN_RIGHTS:
			self.assertEqual(self.listed(doctype, MEMBER), set(), doctype)
			self.assertFalse(self.can("read", doctype, "A", MEMBER), doctype)

	def test_site_wide_manager_still_reads_both(self):
		for doctype in set(OWN_RIGHTS) - {"OmniQuery Template"}:
			self.assertEqual(self.listed(doctype, SITE), {"A", "B"}, doctype)

	def test_surveyors_see_only_their_own_projects(self):
		self.assertEqual(self.listed("OmniQuery Project", FIELD_A), {"A"})
		self.assertFalse(self.can("read", "OmniQuery Project", "B", FIELD_A))

	def test_analytics_and_export_stay_inside_the_workspace(self):
		self.as_user(MANAGER)
		exported = {row[0] for row in export_flattened_responses(format="json")["rows"]}
		self.assertEqual(exported & {r[RESPONSE] for r in self.records.values()}, {self.records["A"][RESPONSE]})
		get_project_analytics(self.records["A"]["OmniQuery Project"])
		other = self.records["B"]["OmniQuery Project"]
		self.assertRaises(frappe.PermissionError, get_project_analytics, other)
		self.assertRaises(frappe.PermissionError, export_flattened_responses, project=other)

	# someone with a different part in each workspace

	def test_manager_here_and_analyst_there(self):
		self.assertEqual(self.listed(RESPONSE, DUAL), {"A", "B"})
		self.assertTrue(self.can("write", RESPONSE, "A", DUAL))
		self.assertTrue(self.can("export", RESPONSE, "B", DUAL))
		for ptype in ("write", "submit", "delete"):
			self.assertFalse(self.can(ptype, RESPONSE, "B", DUAL), ptype)
		self.assertFalse(self.can("write", "OmniQuery Project", "B", DUAL))
		self.assertEqual(self.listed("OmniQuery Respondent", DUAL), {"A"})

	def test_a_manager_cannot_approve_their_own_interview_in_another_workspace(self):
		own = _make_response(self.records["B"]["OmniQuery Template"], DUAL)
		self.as_user(DUAL)
		self.assertIn(own, frappe.get_list(RESPONSE, pluck="name", limit=0))
		self.assertRaises(frappe.PermissionError, apply_response_workflow, own, "Approve")

	def test_a_response_cannot_be_saved_as_already_reviewed(self):
		"""An unsubmitted row needs only write access, and the workflow's roles are site-wide: can_review alone refuses."""
		self.as_user(DUAL)
		own = _insert({**_response(self.records["B"]["OmniQuery Template"], DUAL), "docstatus": 0, "survey_status": "Submitted"})
		for status in ("Supervisor Verified", "Audit Flagged", "Approved", "Rejected"):
			with self.subTest(status=status):
				doc = frappe.get_doc(RESPONSE, own)
				doc.survey_status = status
				with self.assertRaisesRegex(frappe.PermissionError, "Not permitted to review"):
					doc.save()

	def test_a_manager_reviews_in_their_own_workspace(self):
		self.as_user(MANAGER)
		apply_response_workflow(self.records["A"][RESPONSE], "Approve")
		self.assertEqual(frappe.db.get_value(RESPONSE, self.records["A"][RESPONSE], "survey_status"), "Approved")
		self.assertRaises(frappe.PermissionError, apply_response_workflow, self.records["B"][RESPONSE], "Approve")

	# nothing moves across the wall

	def test_records_cannot_be_moved_or_created_across(self):
		other = self.records["B"]
		moves = [
			("OmniQuery Project", "workspace", other["OmniQuery Workspace"]),
			("OmniQuery Project", "workspace", None),
			("OmniQuery Question", "workspace", other["OmniQuery Workspace"]),
			("OmniQuery Question", "scope", "Platform"),
			("OmniQuery Option Set", "workspace", other["OmniQuery Workspace"]),
			("OmniQuery Respondent", "workspace", other["OmniQuery Workspace"]),
			("OmniQuery Supervisor Audit", "survey_response", other[RESPONSE]),
		]
		self.as_user(MANAGER)
		for doctype, field, value in moves:
			doc = frappe.get_doc(doctype, self.records["A"][doctype])
			doc.set(field, value)
			self.assertRaises(frappe.PermissionError, doc.save)

	def test_a_record_cannot_be_pulled_in_from_the_other_workspace(self):
		self.as_user(MANAGER)
		own = self.records["A"]["OmniQuery Workspace"]
		for doctype in ("OmniQuery Project", "OmniQuery Question", "OmniQuery Option Set", "OmniQuery Respondent"):
			doc = frappe.get_doc(doctype, self.records["B"][doctype])
			doc.workspace = own
			self.assertRaises(frappe.PermissionError, doc.save)

	def test_create_only_inside_the_workspace(self):
		self.as_user(MANAGER)
		own, other = (self.records[key]["OmniQuery Workspace"] for key in ("A", "B"))
		self.assertTrue(frappe.get_doc(_project("Extra", own)).insert().name)
		for workspace in (other, None):
			self.assertRaises(frappe.PermissionError, frappe.get_doc(_project("Refused", workspace)).insert)
		self.assertRaises(frappe.PermissionError, frappe.get_doc(_workspace("Refused", {MANAGER: "Workspace Admin"})).insert)
		template = {"doctype": "OmniQuery Template", "title": "WsAccess refused", "status": "Draft"}
		self.assertRaises(frappe.PermissionError, frappe.get_doc({**template, "project": self.records["B"]["OmniQuery Project"]}).insert)

	def test_a_choice_list_is_made_only_inside_the_workspace(self):
		self.as_user(MANAGER)
		choice_list = {"doctype": "OmniQuery Option Set", "set_name": "WsAccess Extra", "scope": "Workspace", "status": "Active"}
		own, other = (self.records[key]["OmniQuery Workspace"] for key in ("A", "B"))
		for refused in ({"workspace": other}, {"workspace": None}, {"scope": "Platform"}):
			self.assertRaises(frappe.PermissionError, frappe.get_doc({**choice_list, "workspace": own, **refused}).insert)
		self.assertTrue(frappe.get_doc({**choice_list, "workspace": own}).insert().name)

	def test_a_question_or_choice_list_for_a_project_joins_its_workspace(self):
		"""Someone who runs two workspaces picks only the project: the form has no workspace to show then."""
		self.as_user(MANAGER)
		for doctype, words in (
			("OmniQuery Question", {"label_en": "WsAccess project question", "field_category": "Text Input"}),
			("OmniQuery Option Set", {"set_name": "WsAccess Project List", "status": "Active"}),
		):
			for scope, field, parent in (("Project", "project", "OmniQuery Project"), ("Survey", "survey_template", "OmniQuery Template")):
				new = {"doctype": doctype, "scope": scope, **words}
				if "set_name" in words:
					new["set_name"] += f" {scope}"
				self.assertRaises(frappe.PermissionError, frappe.get_doc({**new, field: self.records["B"][parent]}).insert)
				made = frappe.get_doc({**new, field: self.records["A"][parent]}).insert()
				self.assertEqual(made.workspace, self.records["A"]["OmniQuery Workspace"])
				made.save()

	def test_only_the_workspace_admin_changes_the_team(self):
		self.assertTrue(self.can("write", "OmniQuery Workspace", "A", ADMIN))
		self.assertFalse(self.can("write", "OmniQuery Workspace", "A", MANAGER))
		self.as_user(ADMIN)
		workspace = frappe.get_doc("OmniQuery Workspace", self.records["A"]["OmniQuery Workspace"])
		plan = workspace.billing_plan
		workspace.billing_plan = "Enterprise" if plan != "Enterprise" else "Free"
		workspace.append("members", {"user": NEWCOMER, "workspace_role": "Workspace Manager"})
		workspace.save()
		self.assertEqual(frappe.db.get_value("OmniQuery Workspace", workspace.name, "billing_plan"), plan)
		self.assertEqual(self.listed(RESPONSE, NEWCOMER), {"A"})

	# membership is the only source of access

	def test_access_ends_with_the_membership(self):
		workspace = frappe.get_doc("OmniQuery Workspace", self.records["A"]["OmniQuery Workspace"])
		workspace.set("members", [m for m in workspace.members if m.user != MANAGER])
		workspace.save(ignore_permissions=True)
		self.assertNotIn(WORKSPACE_ROLE, frappe.get_roles(MANAGER))
		self.assertEqual(self.listed(RESPONSE, MANAGER), set())
		self.assertFalse(self.can("read", RESPONSE, "A", MANAGER))

	def test_losing_one_workspace_keeps_the_other(self):
		second = frappe.get_doc(_workspace("Second", {MANAGER: "Workspace Manager"})).insert(ignore_permissions=True)
		frappe.delete_doc("OmniQuery Workspace", second.name, ignore_permissions=True)
		self.assertIn(WORKSPACE_ROLE, frappe.get_roles(MANAGER))
		self.assertEqual(self.listed(RESPONSE, MANAGER), {"A"})

	def test_a_moved_project_takes_its_data_along(self):
		project = frappe.get_doc("OmniQuery Project", self.records["A"]["OmniQuery Project"])
		project.workspace = self.records["B"]["OmniQuery Workspace"]
		project.save(ignore_permissions=True)
		self.assertEqual(self.listed(RESPONSE, MANAGER), set())
		self.assertEqual(self.listed(RESPONSE, OTHER), {"A", "B"})

	# respondents and surveyors belong to a workspace

	def test_a_respondent_is_registered_in_the_managers_workspace(self):
		self.as_user(MANAGER)
		name = register_respondent({"respondent_uid": "WSACC-NEW", "primary_name": "New Person"})["name"]
		self.assertEqual(frappe.db.get_value("OmniQuery Respondent", name, "workspace"), self.records["A"]["OmniQuery Workspace"])

	def test_two_workspaces_can_register_the_same_uid(self):
		names = []
		for user in (MANAGER, OTHER):
			self.as_user(user)
			names.append(register_respondent({"respondent_uid": "WSACC-SAME", "primary_name": "Same Person"})["name"])
		self.assertEqual(len(set(names)), 2)

	def test_sync_matches_respondents_of_its_own_workspace_only(self):
		template = self.records["A"]["OmniQuery Template"]
		own, other = (self.records[key]["OmniQuery Respondent"] for key in ("A", "B"))
		self.assertEqual(resolve_respondent(own, template), own)
		self.assertEqual(resolve_respondent("WSACC-A", template), own)
		self.assertEqual(resolve_respondent("Shared Name", template), own)
		self.assertIsNone(resolve_respondent(other, template))
		self.assertIsNone(resolve_respondent("WSACC-B", template))

	def test_a_response_cannot_be_linked_to_another_workspaces_respondent(self):
		self.as_user(MANAGER)
		doc = frappe.get_doc(_response(self.records["A"]["OmniQuery Template"], "Administrator"))
		doc.respondent = self.records["B"]["OmniQuery Respondent"]
		self.assertRaises(frappe.ValidationError, doc.insert)

	def test_a_shared_surveyor_is_seen_by_both_and_changed_by_neither(self):
		project = frappe.get_doc("OmniQuery Project", self.records["B"]["OmniQuery Project"])
		project.append("members", {"user": FIELD_A, "project_role": "Project User"})
		project.save(ignore_permissions=True)
		for user in (MANAGER, OTHER):
			self.assertTrue(self.can("read", "OmniQuery Surveyor", "A", user), user)
			self.assertFalse(self.can("write", "OmniQuery Surveyor", "A", user), user)

	def test_platform_questions_are_shared_and_read_only(self):
		doc = frappe.get_doc("OmniQuery Question", self.platform_question)
		self.assertTrue(frappe.has_permission("OmniQuery Question", "read", doc=doc, user=MANAGER))
		self.assertFalse(frappe.has_permission("OmniQuery Question", "write", doc=doc, user=MANAGER))


def _insert(values):
	return frappe.get_doc(values).insert(ignore_permissions=True).name


def _workspace(key, members):
	admin = next((user for user, role in members.items() if role == "Workspace Admin"), "Administrator")
	return {"doctype": "OmniQuery Workspace", "workspace_name": f"WsAccess {key}", "workspace_admin": admin,
		"members": [{"user": user, "workspace_role": role} for user, role in members.items()]}


def _project(key, workspace, members=None):
	return {"doctype": "OmniQuery Project", "project_name": f"Test WsAccess {key}", "grantor_organization": "State Mission", "status": "Active",
		"workspace": workspace, "members": [{"user": user, "project_role": role} for user, role in (members or {}).items()]}


def _make_question(key, **scope):
	return _insert({"doctype": "OmniQuery Question", "question_code": f"WSACC_{key}", "label_en": f"WsAccess {key}",
		"question_version": 1, "field_category": "Text Input", "status": "Active", **scope})


def _response(template, owner):
	return {"doctype": RESPONSE, "idempotency_key": new_key(), "survey_template": template, "template_version": 1,
		"survey_status": "Submitted", "docstatus": 1, "surveyor": resolve_surveyor(owner),
		"items": [{"question_code": "Q_CHILDREN", "question_label": "Number of children", "value_numeric": 2}]}


def _make_response(template, owner):
	frappe.set_user(owner)  # sync inserts as the surveyor, so the surveyor owns the row
	name = _insert(_response(template, owner))
	frappe.set_user("Administrator")
	return name


def _make_workspace_records(key):
	workspace = _insert(_workspace(key, WORKSPACES[key]))
	project = _insert(_project(key, workspace, PROJECT_MEMBERS[key]))
	template = frappe.get_doc({"doctype": "OmniQuery Template", "title": f"WsAccess {key}", "project": project, "status": "Draft"}).insert()
	template.submit()
	field_user = {"A": FIELD_A, "B": FIELD_B}[key]
	response = _make_response(template.name, field_user)
	return {
		"OmniQuery Workspace": workspace,
		"OmniQuery Project": project,
		"OmniQuery Template": template.name,
		RESPONSE: response,
		"OmniQuery Question": _make_question(key, scope="Workspace", workspace=workspace),
		"OmniQuery Option Set": _insert({"doctype": "OmniQuery Option Set", "set_name": f"WsAccess {key}", "scope": "Workspace",
			"status": "Active", "workspace": workspace, "options": [{"option_code": "yes", "label_text": "Yes"}]}),
		"OmniQuery Respondent": _insert({"doctype": "OmniQuery Respondent", "respondent_uid": f"WSACC-{key}", "primary_name": "Shared Name",
			"respondent_type": "Individual", "workspace": workspace}),
		"OmniQuery Surveyor": frappe.db.get_value("OmniQuery Surveyor", {"user": field_user}),
		"OmniQuery Supervisor Audit": _insert({"doctype": "OmniQuery Supervisor Audit", "survey_response": response,
			"supervisor": "Administrator", "audit_verdict": "Verified"}),
		"OmniQuery Field Error Log": _insert({"doctype": "OmniQuery Field Error Log", "survey_template": template.name,
			"question_code": f"WSACC_{key}", "error_message": "WsAccess"}),
	}


def _cleanup():
	templates = frappe.get_all("OmniQuery Template", {"title": ["like", "WsAccess%"]}, pluck="name")
	responses = frappe.get_all(RESPONSE, {"survey_template": ["in", templates or ["-"]]}, pluck="name")
	delete_test_docs([
		("OmniQuery Supervisor Audit", {"survey_response": ["in", responses]}),
		*(spec for template in templates for spec in sync_records_of(template)),
		("OmniQuery Respondent", {"respondent_uid": ["like", "WSACC-%"]}),
		("OmniQuery Question", {"question_code": ["like", "WSACC_%"]}),
		("OmniQuery Option Set", {"set_name": ["like", "WsAccess%"]}),
		("OmniQuery Template", {"title": ["like", "WsAccess%"]}),
		("OmniQuery Project", {"project_name": ["like", "Test WsAccess%"]}),
		("OmniQuery Workspace", {"workspace_name": ["like", "WsAccess%"]}),
		("OmniQuery Surveyor", {"user": ["in", list(USERS)]}),
		("User", {"name": ["in", list(USERS)]}),
	])
