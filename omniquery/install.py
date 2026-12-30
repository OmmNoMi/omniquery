import json
import os

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields
from frappe.modules.import_file import import_doc, import_file_by_path
from frappe.modules.utils import get_app_level_files

from omniquery.card_layouts import sync_card_layouts
from omniquery.permissions import WORKSPACE_ROLE
from omniquery.site_settings import save_missing_settings


def after_migrate():
	ensure_roles()
	# The Home workspace and the sidebar are module files, which migrate has imported by now. The
	# icon links to the sidebar, so it comes after them.
	ensure_dashboard_project()
	ensure_number_cards()
	ensure_desktop_icons()
	ensure_default_surveyor()
	ensure_response_workflow()
	sync_app_fixtures()
	sync_card_layouts()
	save_missing_settings()


def ensure_default_surveyor():
	if not frappe.db.exists("DocType", "OmniQuery Surveyor"):
		return
	if not frappe.db.exists("OmniQuery Surveyor", "SURV-Administrator"):
		try:
			frappe.get_doc({
				"doctype": "OmniQuery Surveyor",
				"surveyor_name": "Administrator",
				"user": "Administrator",
				"status": "Active",
			}).insert(ignore_permissions=True)
		except Exception:
			pass


def after_install():
	after_migrate()
	add_starter_records()


def add_starter_records():
	"""Give a new site its first workspace, project and survey. They are the site's own from then on:
	updates never load them, and one that is already there is left alone."""
	folder = frappe.get_app_path("omniquery", "starter")
	for filename in sorted(os.listdir(folder)):
		for record in frappe.get_file_json(os.path.join(folder, filename)):
			if not frappe.db.exists(record["doctype"], record["name"]):
				import_doc(record, data_import=True)


def ensure_roles():
	roles = [
		{"role_name": "OmniQuery Admin", "desk_access": 1},
		{"role_name": "OmniQuery Manager", "desk_access": 1},
		{"role_name": WORKSPACE_ROLE, "desk_access": 1},
		{"role_name": "OmniQuery Analyst", "desk_access": 1},
		{"role_name": "OmniQuery Viewer", "desk_access": 1},
		{"role_name": "OmniQuery User", "desk_access": 0},
	]
	for r in roles:
		if not frappe.db.exists("Role", r["role_name"]):
			frappe.get_doc({"doctype": "Role", **r}).insert(ignore_permissions=True)


def sync_app_fixtures():
	from frappe.utils.fixtures import sync_fixtures

	try:
		sync_fixtures("omniquery")
	except Exception as e:
		frappe.log_error("OmniQuery Fixture Sync Error", str(e))


def ensure_desktop_icons():
	"""Load both shipped icons: "OmniQuery" opens the PWA, "OmniQuery Office" the Desk app.

	Frappe's own import skips a file older than the site's row. Sites from before the rename hold
	the office icon as "OmniQuery" with a newer date, so force it. The import skips link checks,
	which `link_to` needs: it points at the retired Workspace Sidebar archive.
	"""
	if not frappe.db.exists("DocType", "Desktop Icon"):
		return
	for path in get_app_level_files("desktop_icon", "omniquery"):
		import_file_by_path(path, force=True, ignore_version=True)


def ensure_dashboard_project():
	"""The project a dashboard, chart or number card belongs to. workspace_access.py goes by it."""
	field = {
		"fieldname": "omniquery_project",
		"label": "OmniQuery Project",
		"fieldtype": "Link",
		"options": "OmniQuery Project",
		"read_only": 1,
		"no_copy": 1,
		"search_index": 1,
		"module": "OmniQuery",
	}
	create_custom_fields({doctype: [field] for doctype in ("Dashboard", "Dashboard Chart", "Number Card")})


def ensure_number_cards():
	if not frappe.db.exists("DocType", "Number Card"):
		return
	cards = [
		{
			"name": "Awaiting Review",
			"label": "Awaiting Review",
			"type": "Document Type",
			"document_type": "OmniQuery Response",
			"function": "Count",
			"filters_json": json.dumps([["OmniQuery Response", "survey_status", "=", "Submitted"]]),
			"is_public": 1,
			"module": "OmniQuery",
			"color": "#FBBC05",
		},
		{
			"name": "Flagged Responses",
			"label": "Flagged Responses",
			"type": "Document Type",
			"document_type": "OmniQuery Response",
			"function": "Count",
			"filters_json": json.dumps([["OmniQuery Response", "survey_status", "=", "Audit Flagged"]]),
			"is_public": 1,
			"module": "OmniQuery",
			"color": "#EA4335",
		},
		{
			"name": "Collected Today",
			"label": "Collected Today",
			"type": "Document Type",
			"document_type": "OmniQuery Response",
			"function": "Count",
			"filters_json": json.dumps([["OmniQuery Response", "captured_at_local", "Timespan", "today"]]),
			"is_public": 1,
			"module": "OmniQuery",
			"color": "#34A853",
		},
	]
	# Create only: an admin's later edits to a card in Desk must survive bench migrate.
	for card in cards:
		if not frappe.db.exists("Number Card", card["name"]):
			frappe.get_doc({"doctype": "Number Card", **card}).insert(ignore_permissions=True)


RESPONSE_WORKFLOW = "OmniQuery Response Approval"
WORKFLOW_ACTIONS = ("Approve", "Flag for Audit", "Reject", "Verify", "Submit")
# (state, style, doc_status, allow_edit). Only Draft is docstatus 0: sync submits a response, and
# Frappe refuses any transition from a submitted (1) state back to a draft (0) one.
WORKFLOW_STATES = (
	("Draft", "Inverse", "0", "OmniQuery User"),
	("Submitted", "Primary", "1", "OmniQuery Manager"),
	("Supervisor Verified", "Success", "1", "OmniQuery Manager"),
	("Audit Flagged", "Danger", "1", "OmniQuery Manager"),
	("Approved", "Success", "1", "OmniQuery Manager"),
	("Rejected", "Danger", "1", "OmniQuery Manager"),
)
# (state, action, next_state); every review transition is offered to each of REVIEW_ROLES;
# the response's own check keeps a workspace manager to their workspace
REVIEW_ROLES = ("OmniQuery Manager", WORKSPACE_ROLE)
WORKFLOW_TRANSITIONS = (
	("Submitted", "Approve", "Approved"),
	("Submitted", "Flag for Audit", "Audit Flagged"),
	("Submitted", "Reject", "Rejected"),
	("Submitted", "Verify", "Supervisor Verified"),
	("Supervisor Verified", "Approve", "Approved"),
	("Supervisor Verified", "Flag for Audit", "Audit Flagged"),
	("Supervisor Verified", "Reject", "Rejected"),
	("Audit Flagged", "Approve", "Approved"),
	("Audit Flagged", "Reject", "Rejected"),
	("Audit Flagged", "Verify", "Supervisor Verified"),
)


def ensure_response_workflow():
	# Create only, like the number cards: an admin who edits or deactivates it in Desk keeps that.
	if not frappe.db.exists("DocType", "Workflow") or frappe.db.exists("Workflow", RESPONSE_WORKFLOW):
		return
	_ensure_named("Workflow Action Master", "workflow_action_name", WORKFLOW_ACTIONS)
	for state, style, _docstatus, _role in WORKFLOW_STATES:
		_ensure_named("Workflow State", "workflow_state_name", (state,), style=style)
	frappe.get_doc(_response_workflow_payload()).insert(ignore_permissions=True)


def _ensure_named(doctype, name_field, names, **fields):
	for name in names:
		if not frappe.db.exists(doctype, name):
			frappe.get_doc({"doctype": doctype, name_field: name, **fields}).insert(ignore_permissions=True)


def _response_workflow_payload():
	states = [{"state": s, "doc_status": d, "allow_edit": r} for s, _style, d, r in WORKFLOW_STATES]
	submit = {"state": "Draft", "action": "Submit", "next_state": "Submitted", "allowed": "OmniQuery User"}
	review = [{"state": s, "action": a, "next_state": n, "allowed": role} for role in REVIEW_ROLES for s, a, n in WORKFLOW_TRANSITIONS]
	transitions = [{**t, "allow_self_approval": 1} for t in [submit, *review]]
	return {
		"doctype": "Workflow", "workflow_name": RESPONSE_WORKFLOW, "document_type": "OmniQuery Response",
		"workflow_state_field": "survey_status", "is_active": 1, "states": states, "transitions": transitions,
	}
