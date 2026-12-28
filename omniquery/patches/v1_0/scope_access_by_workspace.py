import frappe

from omniquery.install import RESPONSE_WORKFLOW, WORKFLOW_TRANSITIONS, ensure_roles
from omniquery.permissions import REVIEWER_ROLE, WORKSPACE_ROLE, sync_members


def execute():
	"""Workspace roles decide access: the role, its place in the review workflow, and who holds it."""
	ensure_roles()  # after_migrate creates them too, but only after this patch has run
	_add_review_transitions()
	_drop_user_permissions()
	_place_respondents()
	members = [("OmniQuery Project Member", "OmniQuery Project"), ("OmniQuery Workspace Member", "OmniQuery Workspace")]
	for doctype, parenttype in members:
		sync_members(frappe.get_all(doctype, filters={"parenttype": parenttype}, pluck="user", distinct=True))


def _add_review_transitions():
	"""after_migrate never touches an existing workflow. Offer the workspace role the shipped reviews the site still has."""
	if not frappe.db.exists("Workflow", RESPONSE_WORKFLOW):
		return
	workflow = frappe.get_doc("Workflow", RESPONSE_WORKFLOW)
	have = {(t.state, t.action, t.next_state, t.allowed) for t in workflow.transitions}
	missing = [row for row in WORKFLOW_TRANSITIONS if (*row, REVIEWER_ROLE) in have and (*row, WORKSPACE_ROLE) not in have]
	for state, action, next_state in missing:
		row = {"state": state, "action": action, "next_state": next_state, "allowed": WORKSPACE_ROLE, "allow_self_approval": 1}
		workflow.append("transitions", row)
	if missing:
		workflow.save(ignore_permissions=True)


def _drop_user_permissions():
	"""The rows the old sync kept (#62). They would hide a member's own responses, and nothing updates them now."""
	filters = {"allow": "OmniQuery Project", "applicable_for": "OmniQuery Response", "apply_to_all_doctypes": 0}
	for name in frappe.get_all("User Permission", filters=filters, pluck="name"):
		frappe.delete_doc("User Permission", name, ignore_permissions=True, force=True)


def _place_respondents():
	"""A respondent whose responses all sit in one workspace belongs to it. Any other stays with the site-wide roles."""
	response, template, project = map(frappe.qb.DocType, ("OmniQuery Response", "OmniQuery Template", "OmniQuery Project"))
	rows = (
		frappe.qb.from_(response)
		.join(template).on(template.name == response.survey_template)
		.left_join(project).on(project.name == template.project)
		.select(response.respondent, project.workspace)
		.distinct()
		.where(response.respondent.isnotnull())
	).run()
	workspaces = {}
	for respondent, workspace in rows:
		workspaces.setdefault(respondent, set()).add(workspace)
	for respondent, found in workspaces.items():
		if len(found) == 1 and all(found):
			frappe.db.set_value("OmniQuery Respondent", respondent, "workspace", found.pop(), update_modified=False)
