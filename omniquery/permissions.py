import frappe
from frappe import _

# Site-wide roles with unrestricted access across all templates and responses
SUPER_ROLES = {"Administrator", "System Manager", "OmniQuery Admin"}
# Site-wide reviewer: reaches every workspace
REVIEWER_ROLE = "OmniQuery Manager"

# Desk roles that project membership grants and takes away (#62). Each is site-wide in its
# DocPerms; the hooks in workspace_access.py limit it to the member's own projects.
MEMBER_ROLE_GRANTS = {
	"Project Admin": "OmniQuery Analyst",
	"Project Manager": "OmniQuery Analyst",
	"Project Analyst": "OmniQuery Analyst",
	"Project Viewer": "OmniQuery Viewer",
}
# The same for a workspace: it runs every project of that workspace, and nothing outside it.
# A plain Workspace Member gets no data from it, only through the projects they are added to.
WORKSPACE_ROLE = "OmniQuery Workspace Manager"
WORKSPACE_MANAGER_ROLES = ("Workspace Admin", "Workspace Manager")
SYNCED_ROLES = {*MEMBER_ROLE_GRANTS.values(), WORKSPACE_ROLE}
# who gets the OmniQuery Desk app: its workspace, desktop icon and Apps screen entry (#53).
# Field surveyors (OmniQuery User) work in the PWA and are left out.
DESK_APP_ROLES = ("System Manager", "OmniQuery Admin", REVIEWER_ROLE, *sorted(SYNCED_ROLES))
# project roles that may export the project's responses through api.export
EXPORT_PROJECT_ROLES = ("Project Admin", "Project Manager", "Project Analyst")
# project roles that read the project's responses in Desk, and so its analytics (#47)
READ_PROJECT_ROLES = tuple(MEMBER_ROLE_GRANTS)
# project roles that fill in the project's surveys. An analyst and a viewer read answers, they do not add any
COLLECT_PROJECT_ROLES = ("Project Admin", "Project Manager", "Project User")
TEMPLATE_READ_PTYPES = ("read", "print", "email", "share", "export", "report")
TEMPLATE_WRITE_PTYPES = ("write", "submit", "amend", "cancel", "delete")


def is_super_user(user: str | None) -> bool:
	if not user:
		return False
	return user == "Administrator" or bool(set(frappe.get_roles(user)) & SUPER_ROLES)


def can_open_desk_app() -> bool:
	"""The add_to_apps_screen has_permission hook: only DESK_APP_ROLES see OmniQuery on /apps."""
	user = frappe.session.user
	return user == "Administrator" or bool(set(frappe.get_roles(user)) & set(DESK_APP_ROLES))


def is_site_wide_reviewer(user: str) -> bool:
	return is_super_user(user) or REVIEWER_ROLE in frappe.get_roles(user)


def is_unassigned(user: str) -> bool:
	"""Signed in, but in no project and with no site-wide role: the PWA asks them to see their supervisor (#57)."""
	return bool(user) and user != "Guest" and not is_site_wide_reviewer(user) and not get_reachable_projects(user)


def can_view_project(project: str, user: str) -> bool:
	"""Project details are for its members, its workspace's managers and site-wide reviewers, or anyone when it runs a public survey (#57)."""
	if is_site_wide_reviewer(user) or project in get_reachable_projects(user):
		return True
	public = {"project": project, "status": "Published", "docstatus": 1}
	return bool(frappe.get_all("OmniQuery Template", filters=public, or_filters={"is_public": 1, "is_public_citizen_link": 1}, limit=1))


def has_template_permission(doc, ptype: str = "read", user: str | None = None) -> bool:
	user = user or frappe.session.user
	if is_super_user(user):
		return True
	if ptype in TEMPLATE_READ_PTYPES:
		return _can_read_template(doc, user)
	if ptype in TEMPLATE_WRITE_PTYPES:
		return _can_write_template(doc, user)
	return ptype in ("create", "import") and _can_create_template(doc, user)


def _can_read_template(doc, user: str) -> bool:
	if getattr(doc, "is_public", 0) or getattr(doc, "is_public_citizen_link", 0):
		return True
	return getattr(doc, "project", None) in get_reachable_projects(user)


def _can_write_template(doc, user: str) -> bool:
	if manages_all(user, linked_values(doc, "project", "OmniQuery Template")):
		return True
	return "Project Admin" in _get_user_project_roles(getattr(doc, "project", None), user)


def _can_create_template(doc, user: str) -> bool:
	if REVIEWER_ROLE in frappe.get_roles(user) or not getattr(doc, "project", None):
		return True
	return _can_write_template(doc, user)


def _get_user_project_roles(project: str | None, user: str) -> list[str]:
	if not project or not user:
		return []
	return frappe.get_all(
		"OmniQuery Project Member",
		filters={"parent": project, "parenttype": "OmniQuery Project", "user": user},
		pluck="project_role",
	)


def get_member_projects(user: str, project_roles=None) -> list[str]:
	"""Projects the user is a member of, optionally only through one of project_roles."""
	filters = {"parenttype": "OmniQuery Project", "user": user}
	if project_roles:
		filters["project_role"] = ["in", list(project_roles)]
	return frappe.get_all("OmniQuery Project Member", filters=filters, pluck="parent", distinct=True)


def get_managed_workspaces(user: str, workspace_roles=WORKSPACE_MANAGER_ROLES) -> list[str]:
	filters = {"parenttype": "OmniQuery Workspace", "user": user, "workspace_role": ["in", list(workspace_roles)]}
	return frappe.get_all("OmniQuery Workspace Member", filters=filters, pluck="parent", distinct=True)


def get_managed_projects(user: str) -> list[str]:
	"""Every project of the workspaces the user runs."""
	workspaces = get_managed_workspaces(user)
	return frappe.get_all("OmniQuery Project", filters={"workspace": ["in", workspaces]}, pluck="name") if workspaces else []


def get_reachable_projects(user: str, project_roles=None) -> list[str]:
	"""Projects the user works in (optionally only through one of project_roles) or runs through a workspace."""
	return sorted({*get_member_projects(user, project_roles), *get_managed_projects(user)})


def template_workspace(template: str | None) -> str | None:
	project = template and frappe.db.get_value("OmniQuery Template", template, "project")
	return (project and frappe.db.get_value("OmniQuery Project", project, "workspace")) or None


def linked_values(doc, field: str, doctype: str | None = None) -> set:
	"""The value being saved and the one stored: moving a record needs rights at both ends."""
	values = {doc.get(field)}
	if not doc.get("__islocal"):  # not is_new(): the API also checks plain rows
		values.add(frappe.db.get_value(doctype or doc.doctype, doc.name, field))
	return values


def manages_all(user: str, projects: set) -> bool:
	return bool(projects) and projects <= set(get_managed_projects(user))


def permitted_projects(project, project_roles, message: str) -> list[str] | None:
	"""The projects the session user reaches through project_roles or runs through a workspace; None means every project (site-wide reviewer)."""
	user = frappe.session.user
	if is_site_wide_reviewer(user):
		return [project] if project else None
	allowed = get_reachable_projects(user, project_roles)
	if not allowed or (project and project not in allowed):
		frappe.throw(message, frappe.PermissionError)
	return [project] if project else allowed


def get_template_query_conditions(user: str | None = None) -> str:
	user = user or frappe.session.user
	if is_super_user(user):
		return ""
	public_cond = "(`tabOmniQuery Template`.`is_public` = 1 OR `tabOmniQuery Template`.`is_public_citizen_link` = 1)"
	projects = get_reachable_projects(user)
	if not projects:
		return public_cond
	escaped = ", ".join(frappe.db.escape(p) for p in projects)
	return f"({public_cond} OR `tabOmniQuery Template`.`project` IN ({escaped}))"


def sync_member_roles(user: str) -> set[str]:
	"""Grant the Desk roles the user's project and workspace memberships call for (#62).

	Only SYNCED_ROLES are touched; roles an administrator assigned (OmniQuery Manager,
	OmniQuery User...) are left alone. Which records a role reaches is worked out from the
	memberships on every request (workspace_access.py), so there is nothing else to sync.
	"""
	if not user or user == "Administrator" or not frappe.db.exists("User", user):
		return set()
	project_roles = frappe.get_all("OmniQuery Project Member", filters={"parenttype": "OmniQuery Project", "user": user}, pluck="project_role")
	desired = {MEMBER_ROLE_GRANTS[role] for role in project_roles if role in MEMBER_ROLE_GRANTS}
	if get_managed_workspaces(user):
		desired.add(WORKSPACE_ROLE)
	_sync_roles(user, desired)
	return desired


def _sync_roles(user: str, desired: set[str]):
	user_doc = frappe.get_doc("User", user)
	held = {r.role for r in user_doc.roles}
	if (held & SYNCED_ROLES) == desired:
		return
	user_doc.set("roles", [r for r in user_doc.roles if r.role not in SYNCED_ROLES - desired])
	user_doc.append_roles(*desired)
	user_doc.save(ignore_permissions=True)
	_warn_if_role_profile_stripped(user_doc, desired)


def _warn_if_role_profile_stripped(user_doc, desired: set[str]):
	# User.validate keeps only the roles of the user's Role Profiles, so a profile can undo the grant
	missing = desired - {r.role for r in user_doc.roles}
	if missing:
		frappe.msgprint(
			_("{0} has a Role Profile without {1}, so their access is not active. Add the role to that Role Profile.").format(
				frappe.bold(user_doc.name), ", ".join(sorted(missing))
			),
			title=_("Role Profile blocks access"),
			indicator="orange",
		)


def sync_changed_members(doc, role_field: str) -> set[str]:
	"""on_update of a Project or Workspace: only users whose (user, role) rows changed can need another role."""
	before = doc.get_doc_before_save()
	changed = _member_pairs(doc, role_field) ^ (_member_pairs(before, role_field) if before else set())
	users = {user for user, _role in changed}
	sync_members(users)
	return users


def sync_members(users):
	for user in filter(None, users):
		sync_member_roles(user)


def _member_pairs(doc, role_field: str) -> set[tuple[str, str]]:
	return {(m.user, m.get(role_field)) for m in doc.members if m.user}
