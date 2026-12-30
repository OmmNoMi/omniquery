"""Which records of which workspace a user reaches: the permission hooks of every OmniQuery doctype but Template.

A role's DocPerms say what it may do; these hooks say where. The site-wide roles pass untouched.
Everyone else reaches a record through a project they belong to or a workspace they run, looked up
live from the memberships. Each doctype has a list condition and a document check: add both, and
the lines in hooks.py, for a new doctype (tests/test_workspace_access.py fails without them).
"""

import frappe

from omniquery.permissions import (
	EXPORT_PROJECT_ROLES,
	READ_PROJECT_ROLES,
	can_view_project,
	get_managed_projects,
	get_managed_workspaces,
	get_reachable_projects,
	is_site_wide_reviewer,
	linked_values,
	manages_all,
)

READ_PTYPES = ("read", "select", "print")
# what the surveyor's own DocPerm gives on a row they own; more needs the project's workspace
OWNER_PTYPES = ("read", "select", "print", "write", "create", "import")
SURVEYOR_ROLE = "OmniQuery User"
NOTHING = "1=0"


def query_conditions(user: str | None = None, doctype: str | None = None) -> str:
	user = user or frappe.session.user
	return "" if is_site_wide_reviewer(user) else f"({LIST_RULES[doctype](user)})"


def has_permission(doc, ptype: str = "read", user: str | None = None) -> bool:
	user = user or frappe.session.user
	return is_site_wide_reviewer(user) or bool(DOCUMENT_RULES[doc.doctype](doc, ptype, user))


# Project and workspace


def _list_projects(user):
	return _one_of("OmniQuery Project", "name", get_reachable_projects(user))


def _can_project(doc, ptype, user):
	if ptype in READ_PTYPES and can_view_project(doc.name, user):
		return True
	return _runs_workspaces(user, linked_values(doc, "workspace"))


def _list_workspaces(user):
	return _one_of("OmniQuery Workspace", "name", get_managed_workspaces(user))


def _can_workspace(doc, ptype, user):
	if ptype in READ_PTYPES:
		return _runs_workspaces(user, {doc.name})
	# the team decides who sees everything here, so only a Workspace Admin changes it
	return ptype == "write" and doc.name in get_managed_workspaces(user, ("Workspace Admin",))


# Responses, and what hangs off one


def _list_responses(user):
	rules = [_one_of("OmniQuery Response", "project", get_reachable_projects(user, READ_PROJECT_ROLES))]
	if SURVEYOR_ROLE in frappe.get_roles(user):
		rules.append(f"`tabOmniQuery Response`.`owner` = {frappe.db.escape(user)}")
	return " OR ".join(rules)


def _can_response(doc, ptype, user):
	if ptype in OWNER_PTYPES and SURVEYOR_ROLE in frappe.get_roles(user) and _owned_by(doc, user):
		return True
	projects = _response_projects(doc)
	if manages_all(user, projects):
		return True
	if ptype in READ_PTYPES:
		return projects <= set(get_reachable_projects(user, READ_PROJECT_ROLES))
	return ptype in ("export", "report") and projects <= set(get_reachable_projects(user, EXPORT_PROJECT_ROLES))


def _response_projects(doc) -> set:
	"""A response takes its project from its template on save, so a new one is judged by the template's."""
	templates = linked_values(doc, "survey_template") - {None}
	projects = {frappe.db.get_value("OmniQuery Template", template, "project") for template in templates}
	return projects if doc.is_new() else projects | linked_values(doc, "project")


def _owned_by(doc, user) -> bool:
	return doc.is_new() or frappe.db.get_value(doc.doctype, doc.name, "owner") == user


def can_review(response, user: str) -> bool:
	"""Review is for the site-wide reviewer and the managers of the response's workspace, never its own surveyor alone."""
	return is_site_wide_reviewer(user) or manages_all(user, _response_projects(response))


def _list_through(doctype, field, parent):
	def rule(user):
		inside = _one_of(parent, "project", get_managed_projects(user))
		return f"`tab{doctype}`.`{field}` IN (SELECT `tab{parent}`.`name` FROM `tab{parent}` WHERE {inside})"

	return rule


def _can_through(field, parent):
	def rule(doc, ptype, user):
		links = linked_values(doc, field)
		return None not in links and manages_all(user, {frappe.db.get_value(parent, link, "project") for link in links})

	return rule


def _can_error_log(doc, ptype, user):
	# a surveyor's phone files the error; only a manager reads it
	if ptype == "create" and SURVEYOR_ROLE in frappe.get_roles(user):
		return True
	return _can_through("survey_template", "OmniQuery Template")(doc, ptype, user)


# The question library: Platform is shared by everyone, the rest stays where it was made


def _list_library(doctype):
	def rule(user):
		projects = get_reachable_projects(user)
		return " OR ".join([
			f"`tab{doctype}`.`scope` = 'Platform'",
			_one_of(doctype, "workspace", get_managed_workspaces(user)),
			f"(`tab{doctype}`.`scope` = 'Workspace' AND {_one_of(doctype, 'workspace', _workspaces_of(projects))})",
			f"(`tab{doctype}`.`scope` != 'Workspace' AND {_one_of(doctype, 'project', projects)})",
		])

	return rule


def _can_library(doc, ptype, user):
	if ptype in READ_PTYPES:
		return _reads_library(doc, user)
	if "Platform" in linked_values(doc, "scope"):
		return False
	projects = (linked_values(doc, "project") | _projects_of_templates(linked_values(doc, "survey_template"))) - {None}
	if not projects <= set(get_managed_projects(user)):
		return False
	workspaces = linked_values(doc, "workspace")
	# a new one written for a project or survey takes that project's workspace when it is saved
	return _runs_workspaces(user, workspaces) or bool(doc.get("__islocal") and projects and workspaces <= {None})


def _reads_library(doc, user):
	if doc.scope == "Platform" or doc.workspace in get_managed_workspaces(user):
		return True
	projects = get_reachable_projects(user)
	return doc.workspace in _workspaces_of(projects) if doc.scope == "Workspace" else doc.project in projects


def _projects_of_templates(templates) -> set:
	return {frappe.db.get_value("OmniQuery Template", template, "project") for template in templates - {None}}


# People


def _list_respondents(user):
	return _one_of("OmniQuery Respondent", "workspace", get_managed_workspaces(user))


def _can_respondent(doc, ptype, user):
	return _runs_workspaces(user, linked_values(doc, "workspace"))


def _list_surveyors(user):
	return _one_of("OmniQuery Surveyor", "user", _team_of(user))


def _can_surveyor(doc, ptype, user):
	people = linked_values(doc, "user")
	if not people <= set(_team_of(user)):
		return False
	# one record serves every workspace the surveyor works in, so suspending it here would suspend it there
	managed = set(get_managed_projects(user))
	return ptype in READ_PTYPES or all(set(_projects_with(person)) <= managed for person in people)


def _team_of(user) -> list[str]:
	"""Everyone in the workspaces the user runs, and in those workspaces' projects."""
	workspaces, projects = get_managed_workspaces(user), get_managed_projects(user)
	members = _members("OmniQuery Workspace", workspaces) + _members("OmniQuery Project", projects)
	return sorted(filter(None, set(members)))


def _members(doctype, parents) -> list[str]:
	if not parents:
		return []
	return frappe.get_all(f"{doctype} Member", filters={"parenttype": doctype, "parent": ["in", parents]}, pluck="user", distinct=True)


def _projects_with(user) -> list[str]:
	return frappe.get_all("OmniQuery Project Member", filters={"parenttype": "OmniQuery Project", "user": user}, pluck="parent")


# A project's shared results: Frappe's dashboards, charts and number cards. One with no project is not ours.


def _list_shared(doctype):
	def rule(user):
		return f"ifnull(`tab{doctype}`.`omniquery_project`, '') = '' OR {_one_of(doctype, 'omniquery_project', get_reachable_projects(user, READ_PROJECT_ROLES))}"

	return rule


def _can_shared(doc, ptype, user):
	projects = linked_values(doc, "omniquery_project") - {None, ""}
	if ptype in (*READ_PTYPES, "report", "export", "email"):
		return projects <= set(get_reachable_projects(user, READ_PROJECT_ROLES))
	return not projects or manages_all(user, projects)


# Shared pieces


def _one_of(doctype: str, field: str, values) -> str:
	values = [value for value in values if value]
	return f"`tab{doctype}`.`{field}` IN ({', '.join(map(frappe.db.escape, values))})" if values else NOTHING


def _workspaces_of(projects) -> list[str]:
	if not projects:
		return []
	return list(filter(None, frappe.get_all("OmniQuery Project", filters={"name": ["in", projects]}, pluck="workspace", distinct=True)))


def _runs_workspaces(user, workspaces: set) -> bool:
	return bool(workspaces) and workspaces <= set(get_managed_workspaces(user))


LIST_RULES = {
	"OmniQuery Workspace": _list_workspaces,
	"OmniQuery Project": _list_projects,
	"OmniQuery Response": _list_responses,
	"OmniQuery Supervisor Audit": _list_through("OmniQuery Supervisor Audit", "survey_response", "OmniQuery Response"),
	"OmniQuery Field Error Log": _list_through("OmniQuery Field Error Log", "survey_template", "OmniQuery Template"),
	"OmniQuery Question": _list_library("OmniQuery Question"),
	"OmniQuery Option Set": _list_library("OmniQuery Option Set"),
	"OmniQuery Respondent": _list_respondents,
	"OmniQuery Surveyor": _list_surveyors,
	"Dashboard": _list_shared("Dashboard"),
	"Dashboard Chart": _list_shared("Dashboard Chart"),
	"Number Card": _list_shared("Number Card"),
}
DOCUMENT_RULES = {
	"OmniQuery Workspace": _can_workspace,
	"OmniQuery Project": _can_project,
	"OmniQuery Response": _can_response,
	"OmniQuery Supervisor Audit": _can_through("survey_response", "OmniQuery Response"),
	"OmniQuery Field Error Log": _can_error_log,
	"OmniQuery Question": _can_library,
	"OmniQuery Option Set": _can_library,
	"OmniQuery Respondent": _can_respondent,
	"OmniQuery Surveyor": _can_surveyor,
	"Dashboard": _can_shared,
	"Dashboard Chart": _can_shared,
	"Number Card": _can_shared,
}
