"""Getting a workspace going: what to do next, and inviting people who have no login yet."""

from urllib.parse import urlencode

import frappe
from frappe import _
from frappe.utils import cint, now_datetime, validate_email_address

from omniquery.api.limits import hourly_limit
from omniquery.permissions import (
	COLLECT_PROJECT_ROLES,
	WORKSPACE_MANAGER_ROLES,
	get_managed_workspaces,
	is_super_user,
)
from omniquery.site_settings import site_settings

PROJECT, WORKSPACE = "OmniQuery Project", "OmniQuery Workspace"
SURVEY, ANSWER = "OmniQuery Template", "OmniQuery Response"
FIELD_APP = "/omniquery"
# each team's role field and the time a person joined it
TEAMS = {PROJECT: ("project_role", "assigned_on"), WORKSPACE: ("workspace_role", "added_on")}


@frappe.whitelist(methods=["POST"])
@hourly_limit(60)
def invite_person(team: str, name: str, email: str, full_name: str, role: str) -> dict:
	"""Adds a person to a project's or a workspace's team. Someone new gets a login and Frappe's welcome
	email, where they set their password. Their roles follow from the team, as for anyone in it."""
	if team not in TEAMS:
		frappe.throw(_("People can be invited to a project or a workspace."))
	doc = frappe.get_doc(team, name, check_permission="write")
	role_field, joined_field = TEAMS[team]
	if role not in frappe.get_meta(doc.meta.get_field("members").options).get_options(role_field).split("\n"):
		frappe.throw(_("{0} is not a role in this team.").format(role))

	email = validate_email_address(email.strip().lower(), throw=True)
	if any(member.user == email for member in doc.members):
		frappe.throw(_("{0} is already in this team.").format(email))

	enabled = frappe.db.get_value("User", email, "enabled")
	if enabled == 0:
		frappe.throw(_("The login of {0} is turned off. Ask your main admin to turn it on.").format(email))
	if enabled is None:
		_create_login(email, full_name, role)

	doc.append("members", {"user": email, role_field: role, joined_field: now_datetime()})
	doc.save()
	return {"is_new": enabled is None, "user": email}


def _create_login(email, full_name, role):
	if not is_super_user(frappe.session.user) and not cint(site_settings().managers_can_invite):
		frappe.throw(_("Only your main admin can add people who have no login yet."), frappe.PermissionError)
	user = frappe.new_doc("User")
	user.update({"email": email, "first_name": full_name.strip(), "send_welcome_email": 1})
	if role in COLLECT_PROJECT_ROLES:
		user.redirect_url = FIELD_APP
	# a manager runs a team, not the site's users; the checks above stand in for that permission
	user.insert(ignore_permissions=True)


@frappe.whitelist()
def get_first_steps() -> dict | None:
	"""What is left to set up, for the person who sets it up, or None when there is nothing."""
	user = frappe.session.user
	if is_super_user(user):
		return _unfinished(_("Set up OmniQuery"), _platform_steps())
	for workspace in reversed(get_managed_workspaces(user)):
		title = frappe.db.get_value(WORKSPACE, workspace, "workspace_title") or workspace
		if found := _unfinished(_("Set up {0}").format(title), _workspace_steps(workspace)):
			return found
	return None


def _unfinished(title, steps):
	return None if all(step["done"] for step in steps) else {"title": title, "steps": steps}


def _platform_steps():
	workspaces = frappe.get_all(WORKSPACE, order_by="creation desc", pluck="name")
	run = frappe.get_all(
		"OmniQuery Workspace Member",
		filters={"parenttype": WORKSPACE, "workspace_role": ["in", WORKSPACE_MANAGER_ROLES], "user": ["!=", frappe.session.user]},
		pluck="parent",
	)
	waiting = [name for name in workspaces if name not in run]
	return [
		_step("workspace", _("Add a workspace"), _("One for each customer or department."), workspaces, _new(WORKSPACE)),
		_step(
			"manager",
			_("Invite the person who runs it"),
			_("They add the projects, the surveys and the team."),
			workspaces and not waiting,
			_form(WORKSPACE, waiting[0] if waiting else None),
		),
	]


def _workspace_steps(workspace):
	projects = frappe.get_all(PROJECT, filters={"workspace": workspace}, order_by="creation desc", pluck="name")
	project = projects[0] if projects else None
	inside = {"project": ["in", projects or [""]]}
	surveys = frappe.get_all(SURVEY, filters=inside, fields=["name", "docstatus"], order_by="creation desc")
	drafts = [survey.name for survey in surveys if survey.docstatus == 0]
	published = [survey.name for survey in surveys if survey.docstatus == 1]
	people = frappe.get_all(
		"OmniQuery Project Member",
		filters={"parent": inside["project"], "project_role": ["in", COLLECT_PROJECT_ROLES]},
		limit=1,
	)
	return [
		_step("project", _("Add a project"), _("The work the surveys belong to."), projects, _new(PROJECT, workspace=workspace)),
		_step("survey", _("Write a survey"), _("Its sections, questions and choices."), surveys, _new(SURVEY, project=project)),
		_step(
			"publish",
			_("Publish the survey"),
			_("Open it and press Publish. People can answer it from then on."),
			published,
			_form(SURVEY, drafts[0] if drafts else None),
		),
		_step("people", _("Invite the people who ask"), _("They get an email with a link."), people, _form(PROJECT, project)),
		_step(
			"answer",
			_("Collect the first answer"),
			_("Try the survey yourself in the field app."),
			published and frappe.db.exists(ANSWER, inside),
			f"{FIELD_APP}/{published[0]}" if published else None,
		),
	]


def _step(key, title, description, done, url):
	return {"key": key, "title": title, "description": description, "done": bool(done), "url": url}


def _new(doctype, **values):
	query = urlencode({field: value for field, value in values.items() if value})
	return f"/desk/{frappe.scrub(doctype).replace('_', '-')}/new{'?' + query if query else ''}"


def _form(doctype, name):
	return f"/desk/{frappe.scrub(doctype).replace('_', '-')}/{name}" if name else None
