"""How a customer gets started: people who have no login yet are invited, and Home says what comes next."""

import frappe

from omniquery.api.getting_started import get_first_steps, invite_person
from omniquery.tests.test_workspace_access import MANAGER, MEMBER, NEWCOMER, OTHER, TwoWorkspaces
from omniquery.tests.utils import delete_test_docs

PROJECT = "OmniQuery Project"
WORKSPACE = "OmniQuery Workspace"
INVITED = "invited_getting_started@ommnomi.test"


class TestInvitePerson(TwoWorkspaces):
	def invite(self, by=MANAGER, team=PROJECT, key="A", email=INVITED, role="Project User"):
		self.as_user(by)
		try:
			return invite_person(team=team, name=self.records[key][team], email=email, full_name="New Person", role=role)
		finally:
			self.as_user("Administrator")

	def roles_in(self, team, key, user):
		rows = frappe.get_doc(team, self.records[key][team]).members
		return [row.get("project_role") or row.get("workspace_role") for row in rows if row.user == user]

	def test_a_new_person_gets_a_login_and_joins_the_team(self):
		self.assertTrue(self.invite()["is_new"])
		self.assertEqual(self.roles_in(PROJECT, "A", INVITED), ["Project User"])
		user = frappe.get_doc("User", INVITED)
		self.assertEqual((user.full_name, user.enabled), ("New Person", 1))
		# an interviewer works in the field app, so that is where setting the password leads
		self.assertEqual(user.redirect_url, "/omniquery")

	def test_an_invited_person_gets_only_what_the_team_role_gives(self):
		self.invite(role="Project Viewer")
		given = {role for role in frappe.get_roles(INVITED) if role.startswith("OmniQuery") or role == "System Manager"}
		self.assertEqual(given, {"OmniQuery Viewer"})

	def test_someone_with_a_login_joins_without_a_second_one(self):
		self.assertFalse(self.invite(email=NEWCOMER.upper())["is_new"])
		self.assertEqual(self.roles_in(PROJECT, "A", NEWCOMER), ["Project User"])
		self.assertNotEqual(frappe.db.get_value("User", NEWCOMER, "full_name"), "New Person")

	def test_nobody_is_in_a_team_twice(self):
		self.invite()
		with self.assertRaises(frappe.ValidationError):
			self.invite(role="Project Viewer")
		self.assertEqual(self.roles_in(PROJECT, "A", INVITED), ["Project User"])

	def test_only_who_may_change_the_team_can_invite(self):
		for by, team, key, role in (
			(MEMBER, PROJECT, "A", "Project User"),
			(OTHER, PROJECT, "A", "Project User"),
			(MANAGER, PROJECT, "B", "Project User"),
			# a Workspace Manager does not decide who runs the workspace
			(MANAGER, WORKSPACE, "A", "Workspace Admin"),
		):
			with self.assertRaises(frappe.PermissionError, msg=f"{by} {team} {key}"):
				self.invite(by=by, team=team, key=key, role=role)
		self.assertFalse(frappe.db.exists("User", INVITED))

	def test_a_wrong_role_team_or_address_makes_no_login(self):
		for wrong in ({"role": "System Manager"}, {"email": "not an address"}, {"role": "Workspace Admin"}):
			with self.assertRaises(frappe.ValidationError, msg=str(wrong)):
				self.invite(**wrong)
		self.as_user("Administrator")
		with self.assertRaises(frappe.ValidationError):
			invite_person(team="User", name="Administrator", email=INVITED, full_name="New Person", role="Project User")
		self.assertFalse(frappe.db.exists("User", INVITED))

	def test_a_turned_off_login_stays_off(self):
		frappe.db.set_value("User", NEWCOMER, "enabled", 0)
		with self.assertRaises(frappe.ValidationError):
			self.invite(email=NEWCOMER)
		self.assertEqual(self.roles_in(PROJECT, "A", NEWCOMER), [])

	def test_the_platform_can_keep_new_logins_to_itself(self):
		frappe.db.set_single_value("OmniQuery Settings", "managers_can_invite", 0)
		with self.assertRaises(frappe.PermissionError):
			self.invite()
		self.assertFalse(self.invite(email=NEWCOMER)["is_new"])
		self.assertTrue(self.invite(by="Administrator")["is_new"])


class TestFirstSteps(TwoWorkspaces):
	def steps(self, user):
		self.as_user(user)
		try:
			found = get_first_steps()
			return found and {step["key"]: step["done"] for step in found["steps"]}
		finally:
			self.as_user("Administrator")

	def test_a_new_workspace_starts_with_its_project(self):
		name = frappe.get_doc({"doctype": WORKSPACE, "workspace_name": "WsAccess New", "workspace_admin": NEWCOMER}).insert().name
		self.assertEqual(
			self.steps(NEWCOMER), {"project": False, "survey": False, "publish": False, "people": False, "answer": False}
		)
		self.as_user(NEWCOMER)
		self.assertIn(name, get_first_steps()["steps"][0]["url"])

	def test_each_step_is_judged_by_the_managers_own_workspace(self):
		# workspace A has a project, a published survey, an interviewer and an answer; the steps are over
		self.assertIsNone(self.steps(MANAGER))
		response = self.records["A"]["OmniQuery Response"]
		delete_test_docs([("OmniQuery Response", {"name": response})])
		self.assertEqual(self.steps(MANAGER)["answer"], False)
		self.assertIsNone(self.steps(OTHER))

	def test_people_who_set_nothing_up_get_no_steps(self):
		for user in (MEMBER, "Guest"):
			self.assertIsNone(self.steps(user))

	def test_the_main_admin_starts_with_workspaces(self):
		self.assertIn(self.steps("Administrator"), (None, {"workspace": True, "manager": False}))
		for name in frappe.get_all(WORKSPACE, pluck="name"):
			frappe.db.delete("OmniQuery Workspace Member", {"parent": name})
		self.assertEqual(self.steps("Administrator"), {"workspace": True, "manager": False})


def tearDownModule():
	delete_test_docs([("User", {"name": INVITED})])
	frappe.db.commit()
