"""The OmniDesk card each list opens in. A site without OmniDesk keeps Frappe's own lists.

LAYOUTS says what a card shows; hooks.py (`omnidesk_card_view`) opens the lists in them. The layouts
are written again after every migrate, so a change made on screen belongs in a copy under another name.
The first field of a column is its headline. On a phone every column stacks into one card, so the less
important ones are kept off it with `show_on`.
"""

import frappe


def _(text: str) -> str:
	"""Marks a label for translation. It is stored in English and translated when shown."""
	return text


MUTED = "cv-fx-c-muted"
TITLE = "cv-fx-s-lg cv-fx-w-bold"
WIDE = "Tablet and desktop"
WIDEST = "Desktop only"


def _computed(key: str, label: str) -> dict:
	"""A value a layout cannot work out itself. public/js/omniquery_lists.js fills it in from api/card_details.py."""
	return {"key": key, "label": label, "kind": "Template", "expression": "{name}"}


def _badges(fieldname: str, colours: dict) -> list[dict]:
	return [
		{"fieldname": fieldname, "operator": "Is", "value": value, "target": fieldname, "colour": colour, "style": "Badge"}
		for value, colour in colours.items()
	]


def _open(label: str, icon: str, slug: str, field: str) -> dict:
	"""A button that opens another list, showing only what belongs to this record."""
	return {
		"action_label": label, "icon": icon, "show_label": 1, "is_primary": 1, "action_type": "URL Route",
		"button_style": "Secondary", "action_payload": f"/desk/{slug}?{field}={{name}}",
	}


def _team(role: str, *extra) -> dict:
	"""The people in a workspace's or a project's form. Nobody is in a team twice and the order means nothing."""
	return {
		"view_name": "Team",
		"icon": "users",
		"description": "Everyone in the team, by name, with what they may do.",
		"columns": [
			(_("Name"), None, [("full_name", {})]),
			(_("Login"), None, [("user", {"css_classes": MUTED})]),
			(_("Role"), None, [(role, {"new_line": 1, "css_classes": "indicator-pill blue no-indicator-dot"}), *extra]),
		],
		# No pages: a person is found by scrolling or searching the page, not by turning through sixes
		"options": {"density_hint": "Compact", "allow_reorder": 0, "allow_duplicate": 0, "show_pagination": 0},
	}


TOTALS = _computed("totals", _("Totals"))
TO_REVIEW = _computed("to_review", _("To review"))
# A client may open neither the project nor the interviewer, so a link field would show them its ID
PROJECT_TITLE = _computed("project_title", _("Project"))
WORK_COLUMN = (_("Progress"), None, [("totals", {}), ("to_review", {"css_classes": MUTED})])

LAYOUTS = {
	"OmniQuery Workspace": {
		"view_name": "Workspaces",
		"icon": "building-2",
		"description": "Every workspace with who runs it and how much work is inside.",
		"formulas": [TOTALS, TO_REVIEW, _computed("run_by", _("Run by"))],
		"columns": [
			(_("Workspace"), None, [("workspace_title", {"css_classes": TITLE})]),
			WORK_COLUMN,
			(_("Run by"), WIDE, [("run_by", {"icon": "user"})]),
			(_("Status"), None, [("is_active", {})]),
		],
		"format_rules": _badges("is_active", {"1": "success", "0": "muted"}),
		"actions": [_open(_("Projects"), "folder", "omniquery-project", "workspace")],
	},
	"OmniQuery Project": {
		"view_name": "Projects",
		"icon": "folder",
		"description": "Every project with its workspace, dates and how many answers are in.",
		"formulas": [TOTALS, TO_REVIEW],
		"columns": [
			(_("Project"), None, [("project_name", {"css_classes": TITLE}), ("workspace", {"css_classes": MUTED})]),
			WORK_COLUMN,
			(_("Dates"), WIDEST, [
				("start_date", {"icon": "calendar"}),
				("end_date", {"prefix": _("Until "), "css_classes": MUTED}),
			]),
			(_("Status"), None, [("status", {})]),
		],
		"format_rules": _badges("status", {"Draft": "muted", "Active": "success", "Completed": "primary", "Archived": "muted"}),
		"actions": [
			_open(_("Surveys"), "clipboard-list", "omniquery-template", "project"),
			_open(_("Answers"), "inbox", "omniquery-response", "project"),
		],
	},
	"OmniQuery Template": {
		"view_name": "Surveys",
		"icon": "clipboard-list",
		"description": "Every survey with its project, version and how many answers are in.",
		"formulas": [TOTALS, TO_REVIEW, PROJECT_TITLE],
		"columns": [
			(_("Survey"), None, [("title", {"css_classes": TITLE}), ("project_title", {"css_classes": MUTED})]),
			WORK_COLUMN,
			(_("Published"), WIDEST, [
				("published_at", {"css_classes": "compact-time"}),
				("version", {"prefix": _("Version "), "css_classes": MUTED}),
			]),
			(_("Status"), None, [("status", {})]),
		],
		"format_rules": _badges("status", {"Draft": "muted", "Published": "success", "Deprecated": "warning"}),
		"actions": [
			_open(_("Results"), "bar-chart-3", "omniquery-analytics", "survey_template"),
			_open(_("Answers"), "inbox", "omniquery-response", "survey_template"),
		],
	},
	"OmniQuery Response": {
		"view_name": "Answers",
		"icon": "inbox",
		"description": "Every filled survey: who collected it, when, and where its review stands.",
		"formulas": [PROJECT_TITLE, _computed("collected_by", _("Collected by"))],
		"columns": [
			(_("Answer"), None, [("title", {"css_classes": TITLE}), ("project_title", {"css_classes": MUTED})]),
			(_("Collected by"), None, [
				("collected_by", {"icon": "user"}),
				("captured_at_local", {"css_classes": f"compact-time {MUTED}"}),
			]),
			(_("Location"), WIDEST, [("gps_status", {"icon": "map-pin", "css_classes": MUTED})]),
			(_("Status"), None, [("survey_status", {}), ("is_outlier_flagged", {})]),
		],
		"format_rules": [
			*_badges("survey_status", {
				"Draft": "muted", "Submitted": "warning", "Supervisor Verified": "primary",
				"Audit Flagged": "danger", "Approved": "success", "Rejected": "danger",
			}),
			*_badges("is_outlier_flagged", {"1": "warning"}),
			{"fieldname": "audio_recording", "operator": "Is Empty", "target": "action:Play recording", "style": "Hide"},
		],
		"actions": [
			# Flag and Reject need a reason, which only the form asks for
			{"action_label": _("Approve"), "icon": "check", "show_label": 1, "is_primary": 1,
				"action_type": "Workflow Action", "button_style": "Secondary", "action_payload": "Approve"},
			{"action_label": _("Play recording"), "icon": "play", "is_primary": 1, "action_type": "Client Script",
				"button_style": "Ghost",
				"action_payload": "frappe.listview_settings['OmniQuery Response'].button.action(doc)"},
		],
	},
}

LAYOUTS["OmniQuery Workspace Member"] = _team("workspace_role")
LAYOUTS["OmniQuery Project Member"] = _team(
	"project_role", ("daily_target", {"new_line": 0, "show_label": 1, "css_classes": MUTED})
)


def field_rows(columns) -> list[dict]:
	rows = []
	for label, show_on, fields in columns:
		rows.append({"is_group_header": 1, "group_label": label, "show_group_label": 1, "show_on": show_on or "All devices"})
		rows += [{"fieldname": f, "show_label": 0, "new_line": int(i > 0), **look} for i, (f, look) in enumerate(fields)]
	return rows


def after_app_install(app: str):
	"""OmniDesk may be installed after OmniQuery."""
	if app == "omnidesk":
		sync_card_layouts()


def sync_card_layouts():
	if "omnidesk" not in frappe.get_installed_apps():
		return
	for doctype, layout in LAYOUTS.items():
		key = {"ref_doctype": doctype, "view_name": layout["view_name"], "is_standard": 1}
		name = frappe.db.exists("Card View Setup", key)
		doc = frappe.get_doc("Card View Setup", name) if name else frappe.new_doc("Card View Setup")
		rows = field_rows(layout["columns"])
		headline = rows[1]
		doc.update({
			**key,
			**{part: layout.get(part, []) for part in ("formulas", "format_rules", "actions")},
			"icon": layout["icon"],
			"description": layout["description"],
			"density_hint": "Comfortable",
			"show_index": 0,
			"primary_field": headline["fieldname"],
			"primary_css_classes": headline.get("css_classes"),
			"secondary_fields": rows,
			**layout.get("options", {}),
		})
		doc.save(ignore_permissions=True)
