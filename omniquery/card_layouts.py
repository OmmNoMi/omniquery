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
	"""A value a layout cannot work out itself. public/js/omniquery_lists.js gets it from api/card_details.py."""
	return {"key": key, "label": label, "kind": "Template", "expression": f"{{{key}}}"}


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


def _icon(action: dict) -> dict:
	"""Without its label, so the next step is the one button that asks to be read."""
	return {**action, "show_label": 0, "button_style": "Ghost"}


def _script(label: str, icon: str, script: str) -> dict:
	return {
		"action_label": label, "icon": icon, "show_label": 1, "is_primary": 1, "action_type": "Client Script",
		"button_style": "Primary", "action_payload": script,
	}


def _step(label: str, icon: str, route: str) -> dict:
	"""The next step of a project: a button that shows only while `next_step` is its label (_step_rules)."""
	return {
		"action_label": label, "icon": icon, "show_label": 1, "is_primary": 1, "action_type": "URL Route",
		"button_style": "Primary", "action_payload": f"/desk/{route}",
	}


def _step_rules(steps: list[dict]) -> list[dict]:
	return [
		{"fieldname": "next_step", "operator": "Is Not", "value": label, "target": f"action:{label}", "style": "Hide"}
		for label in (step["action_label"] for step in steps)
	]


def _translate() -> dict:
	"""A button on a survey form's row that opens the Translate window at that row."""
	return {
		"action_label": _("Translate"), "icon": "languages", "show_label": 1, "is_primary": 1,
		"action_type": "Client Script", "button_style": "Ghost",
		"action_payload": "omniquery.translate_row(frm, doc)",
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


FORM_ROWS = {"density_hint": "Compact", "allow_reorder": 1, "allow_duplicate": 1, "show_pagination": 0}

TOTALS = _computed("totals", _("Totals"))
TO_REVIEW = _computed("to_review", _("To review"))
# A client may open neither the project nor the interviewer, so a link field would show them its ID
PROJECT_TITLE = _computed("project_title", _("Project"))
WORK_COLUMN = (_("Progress"), None, [("totals", {}), ("to_review", {"css_classes": MUTED})])

# api/card_details.py (_next_step) picks one of these for each project
PROJECT_STEPS = [
	_step(_("Add a survey"), "plus", "omniquery-template/new?project={name}"),
	_step(_("Publish a survey"), "send", "omniquery-template?project={name}"),
	_step(_("Add surveyors"), "user-plus", "omniquery-project/{name}"),
	_step(_("Review answers"), "list-checks", "omniquery-response?project={name}&survey_status=Submitted"),
	_step(_("Open dashboard"), "layout-dashboard", "dashboard-view/{dashboard}"),
	_step(_("See results"), "chart-column", "omniquery-analytics?project={name}"),
]

COPY_LINK = "omniquery.copy_survey_link(doc)"
# api/card_details.py (_survey_details) picks one of these for each survey
SURVEY_STEPS = [
	_step(_("Write questions"), "pencil", "omniquery-template/{name}"),
	_step(_("Check and publish"), "send", "omniquery-template/{name}"),
	_step(_("Add surveyors"), "user-plus", "omniquery-project/{project}"),
	_step(_("Check the team"), "users", "omniquery-project/{project}"),
	_script(_("Copy the link"), "link", COPY_LINK),
	_script(_("Start an interview"), "play", "omniquery.open_survey(doc)"),
	_step(_("Review answers"), "list-checks", "omniquery-response?survey_template={review_in}&survey_status=Submitted"),
	_step(_("See results"), "chart-column", "omniquery-analytics?survey_template={name}"),
]

TRANSLATE = "omniquery.translate_card(cur_list, doc)"
# api/card_details.py (_question_step) picks one of these for each question
QUESTION_STEPS = [
	_step(_("Write the choices"), "pencil", "omniquery-question/{name}"),
	_step(_("Check and publish"), "send", "omniquery-question/{name}"),
	_script(_("Translate"), "languages", TRANSLATE),
]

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
		"description": "Every project from fieldwork to dashboard: what it is, how far, who runs it and what to do next.",
		"formulas": [
			TOTALS, TO_REVIEW, _computed("place", _("Paid for by")), _computed("progress", _("Progress")),
			_computed("time_left", _("Time left")), _computed("people", _("Team")), _computed("dashboard", _("Dashboard")),
			_computed("next_step", _("Next step")), _computed("time_state", _("Time")), _computed("review_state", _("Review")),
			_computed("about", _("About")), _computed("where", _("Places")), _computed("languages", _("Languages")),
			_computed("pace", _("Latest answers")), _computed("approved", _("Approved")), _computed("shared", _("Dashboard")),
			_computed("dates", _("Dates")), _computed("team_roles", _("Roles")),
		],
		"columns": [
			(_("Project"), None, [
				("project_name", {"css_classes": TITLE}),
				("status", {"new_line": 0}),
				("place", {"css_classes": f"omnidesk-fx-clamp {MUTED}"}),
				("about", {"css_classes": f"omnidesk-fx-clamp {MUTED}"}),
				("where", {"icon": "map-pin", "css_classes": MUTED}),
				("languages", {"icon": "languages", "new_line": 0, "css_classes": MUTED}),
			]),
			(_("Progress"), None, [
				("progress", {"css_classes": "cv-fx-c-success omnidesk-fx-bar omnidesk-fx-bar-wide"}),
				("totals", {"css_classes": MUTED}),
				("pace", {"icon": "activity", "css_classes": MUTED}),
				("to_review", {"css_classes": MUTED}),
				("approved", {"icon": "check", "new_line": 0, "css_classes": MUTED}),
				("shared", {"icon": "layout-dashboard", "css_classes": MUTED}),
			]),
			(_("Time and team"), None, [
				("time_left", {}),
				("dates", {"icon": "calendar", "css_classes": MUTED}),
				("people", {"icon": "user", "css_classes": MUTED}),
				("team_roles", {"icon": "users", "css_classes": MUTED}),
			]),
		],
		"format_rules": [
			*_badges("status", {"Draft": "muted", "Active": "success", "Completed": "primary", "Archived": "muted"}),
			{"fieldname": "time_state", "operator": "Is", "value": "Late", "target": "time_left", "colour": "danger", "style": "Badge"},
			{"fieldname": "time_state", "operator": "Is", "value": "Soon", "target": "time_left", "colour": "warning", "style": "Badge"},
			{"fieldname": "review_state", "operator": "Is", "value": "Waiting", "target": "to_review", "colour": "warning", "style": "Badge"},
			*_step_rules(PROJECT_STEPS),
		],
		"actions": [
			*PROJECT_STEPS,
			_icon(_open(_("Surveys"), "clipboard-list", "omniquery-template", "project")),
			_icon(_open(_("Answers"), "inbox", "omniquery-response", "project")),
		],
	},
	"OmniQuery Template": {
		"view_name": "Surveys",
		"icon": "clipboard-list",
		"description": "Every survey: what it asks, who can answer, how the answers come in and what to do next.",
		"formulas": [
			TOTALS, TO_REVIEW, PROJECT_TITLE, _computed("next_step", _("Next step")), _computed("review_state", _("Review")),
			_computed("asks", _("Questions")), _computed("interviewed", _("Who Is Interviewed")),
			_computed("languages", _("Languages")), _computed("open_to", _("Who Can Answer")),
			_computed("pace", _("Latest answers")), _computed("approved", _("Approved")),
			_computed("version_text", _("Version")), _computed("since", _("Since")), _computed("newer", _("Newer version")),
			_computed("earlier", _("Earlier versions")), _computed("pace_state", _("Pace")),
			_computed("can_open", _("Can be opened")), _computed("can_share", _("Can be shared")),
			_computed("can_analyse", _("Has results")), _computed("can_browse", _("Has answers")),
		],
		"columns": [
			(_("Survey"), None, [
				("title", {"css_classes": TITLE}),
				("project_title", {"css_classes": f"omnidesk-fx-clamp {MUTED}"}),
				("asks", {"icon": "list", "css_classes": MUTED}),
				("languages", {"icon": "languages", "new_line": 0, "css_classes": MUTED}),
			]),
			(_("Progress"), None, [
				("totals", {}),
				("pace", {"icon": "activity", "css_classes": MUTED}),
				("to_review", {"css_classes": MUTED}),
				("approved", {"icon": "check", "new_line": 0, "css_classes": MUTED}),
				("earlier", {}),
			]),
			(_("Version and access"), None, [
				("version_text", {}),
				("status", {"new_line": 0}),
				("newer", {"css_classes": MUTED}),
				("since", {"icon": "calendar", "css_classes": MUTED}),
				("open_to", {"icon": "users", "css_classes": MUTED}),
				("interviewed", {"icon": "contact", "css_classes": MUTED}),
			]),
		],
		"format_rules": [
			*_badges("status", {"Draft": "muted", "Published": "success", "Deprecated": "muted"}),
			{"fieldname": "status", "operator": "Is", "value": "Deprecated", "target": "card", "style": "Dim"},
			{"fieldname": "pace_state", "operator": "Is", "value": "Quiet", "target": "pace", "colour": "warning", "style": "Badge"},
			{"fieldname": "earlier", "operator": "Is Set", "target": "earlier", "colour": "warning", "style": "Badge"},
			{"fieldname": "review_state", "operator": "Is", "value": "Waiting", "target": "to_review", "colour": "warning", "style": "Badge"},
			*_step_rules(SURVEY_STEPS),
			*({"fieldname": key, "operator": "Is Empty", "target": f"action:{label}", "style": "Hide"} for key, label in (
				("can_open", _("Open in App")), ("can_share", _("Copy link")), ("can_analyse", _("Results")), ("can_browse", _("Answers")),
			)),
		],
		"actions": [
			*SURVEY_STEPS,
			_icon(_script(_("Open in App"), "eye", "omniquery.open_survey(doc)")),
			_icon(_script(_("Copy link"), "link", COPY_LINK)),
			_icon(_open(_("Results"), "chart-column", "omniquery-analytics", "survey_template")),
			_icon(_open(_("Answers"), "inbox", "omniquery-response", "survey_template")),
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


CHOICES = _computed("choices", _("Choices"))
USED = _computed("used", _("Used in"))
OPEN_TO = _computed("open_to", _("Who can use it"))
IN_USE = {"Draft": "muted", "Active": "success", "Inactive": "muted"}
OUT_OF_USE = {"fieldname": "status", "operator": "Is", "value": "Inactive", "target": "card", "style": "Dim"}

LAYOUTS |= {
	"OmniQuery Question": {
		"view_name": "Questions",
		"icon": "circle-question-mark",
		"description": "The question library: each question with its choices, the surveys that ask it and what to do next.",
		"formulas": [
			CHOICES, USED, OPEN_TO,
			_computed("kind", _("Kind of answer")),
			_computed("languages", _("Languages")),
			_computed("untranslated", _("Not translated")),
			_computed("used_in", _("Surveys")),
			_computed("version_text", _("Version")),
			_computed("newer", _("Newer version")),
			_computed("next_step", _("Next step")),
			_computed("can_translate", _("Can be translated")),
			_computed("can_browse", _("Has surveys")),
		],
		"columns": [
			(_("Question"), None, [
				("label_en", {"css_classes": TITLE}),
				("choices", {"css_classes": f"omnidesk-fx-clamp {MUTED}"}),
				("kind", {"icon": "message-circle-question-mark", "css_classes": MUTED}),
				("languages", {"icon": "languages", "new_line": 0, "css_classes": MUTED}),
			]),
			(_("Used in"), WIDE, [("used", {}), ("used_in", {"css_classes": f"omnidesk-fx-clamp {MUTED}"}), ("untranslated", {"icon": "languages"})]),
			(_("Version and access"), None, [
				("version_text", {}),
				("status", {"new_line": 0}),
				("newer", {"css_classes": MUTED}),
				("open_to", {"icon": "users", "css_classes": MUTED}),
			]),
		],
		"format_rules": [
			*_badges("status", IN_USE),
			OUT_OF_USE,
			{"fieldname": "untranslated", "operator": "Is Set", "target": "untranslated", "colour": "warning", "style": "Badge"},
			*_step_rules(QUESTION_STEPS),
			*(
				{"fieldname": key, "operator": "Is Empty", "target": f"action:{label}", "style": "Hide"}
				for key, label in (("can_translate", _("Translations")), ("can_browse", _("Its surveys")))
			),
		],
		"actions": [
			*QUESTION_STEPS,
			_icon(_script(_("Translations"), "languages", TRANSLATE)),
			_icon(_script(_("Its surveys"), "clipboard-list", "omniquery.show_surveys_of(doc)")),
		],
	},
	"OmniQuery Option Set": {
		"view_name": "Choice Lists",
		"icon": "list",
		"description": "Every list of choices that questions share, with the choices in it.",
		"formulas": [CHOICES, USED, OPEN_TO, _computed("can_browse", _("Has questions"))],
		"columns": [
			(_("Choice list"), None, [("set_name", {"css_classes": TITLE}), ("choices", {"css_classes": f"omnidesk-fx-clamp {MUTED}"})]),
			(_("Used in"), WIDE, [("used", {})]),
			(_("Access"), None, [("status", {}), ("open_to", {"icon": "users", "css_classes": MUTED})]),
		],
		"format_rules": [
			*_badges("status", IN_USE),
			OUT_OF_USE,
			{"fieldname": "can_browse", "operator": "Is Empty", "target": f"action:{_('Its questions')}", "style": "Hide"},
		],
		"actions": [_icon(_open(_("Its questions"), "circle-question-mark", "omniquery-question", "options_set"))],
	},
	"OmniQuery Surveyor": {
		"view_name": "Surveyors",
		"icon": "user-check",
		"description": "Everyone who collects answers, where they work and when they last sent something.",
		"columns": [
			(_("Surveyor"), None, [("surveyor_name", {"css_classes": TITLE}), ("user", {"css_classes": MUTED})]),
			(_("Area"), None, [("assigned_cluster", {"icon": "map-pin"})]),
			(_("Last active"), WIDE, [("last_active_at", {"css_classes": f"compact-time {MUTED}"})]),
			(_("Status"), None, [("status", {})]),
		],
		"format_rules": _badges("status", {"Active": "success", "Suspended": "danger", "Inactive": "muted"}),
		"actions": [_open(_("Answers"), "inbox", "omniquery-response", "surveyor")],
	},
	"OmniQuery Respondent": {
		"view_name": "Respondents",
		"icon": "contact",
		"description": "Every person, household or business that has been interviewed.",
		"columns": [
			(_("Name"), None, [("primary_name", {"css_classes": TITLE}), ("respondent_uid", {"css_classes": MUTED})]),
			(_("Type"), None, [("respondent_type", {})]),
			(_("Place"), WIDE, [("village_city", {"icon": "map-pin"}), ("district", {"css_classes": MUTED})]),
		],
		"actions": [_open(_("Answers"), "inbox", "omniquery-response", "respondent")],
	},
	"OmniQuery Supervisor Audit": {
		"view_name": "Reviews",
		"icon": "shield-check",
		"description": "Every review of an answer: the decision, who made it and why.",
		"formulas": [_computed("answer_title", _("Answer")), _computed("reviewed_by", _("Reviewed by"))],
		"columns": [
			(_("Decision"), None, [("audit_verdict", {}), ("audit_remarks", {"css_classes": MUTED})]),
			(_("Answer"), None, [("answer_title", {"css_classes": TITLE})]),
			(_("Reviewed by"), WIDE, [("reviewed_by", {"icon": "user"})]),
		],
		"format_rules": _badges("audit_verdict", {
			"Verified": "primary", "Flagged for Re-Survey": "warning", "Rejected": "danger", "Approved": "success",
		}),
	},
	# The tables inside the survey and choice list forms. Their order matters, so rows can be moved.
	"OmniQuery Template Question Reference": {
		"view_name": "Questions",
		"icon": "circle-question-mark",
		"description": "The survey's questions, in the order they are asked.",
		"columns": [
			(_("Question"), None, [("label_en", {}), ("ask_if_answer", {"prefix": _("Only if: "), "css_classes": MUTED})]),
			(_("Choices"), WIDEST, [("options_json", {"css_classes": MUTED})]),
			(_("Answer type"), None, [("field_type", {"new_line": 1, "css_classes": "indicator-pill blue no-indicator-dot"}), ("names_interview", {"css_classes": MUTED})]),
		],
		"actions": [_translate()],
		# An OmniDesk without row groups ignores it and shows one list
		"options": {**FORM_ROWS, "group_rows_by": "section_code"},
	},
	"OmniQuery Section": {
		"view_name": "Sections",
		"icon": "layout-list",
		"description": "The survey's pages, in the order they are shown.",
		"columns": [
			(_("Section"), None, [("section_title", {})]),
			(_("About"), None, [("description", {"css_classes": MUTED})]),
		],
		"actions": [_translate()],
		"options": FORM_ROWS,
	},
	"OmniQuery Supported Language": {
		"view_name": "Languages",
		"icon": "languages",
		"description": "The languages the questions can be asked in.",
		"columns": [
			(_("Language"), None, [("language_name", {})]),
			(_("Default"), None, [("is_default", {"css_classes": MUTED})]),
		],
		"actions": [_translate()],
		# surveys are written in English
		"format_rules": [
			{"fieldname": "language", "operator": "Is Empty", "target": "action:Translate", "style": "Hide"},
			{"fieldname": "language", "operator": "Is", "value": "en", "target": "action:Translate", "style": "Hide"},
		],
		"options": FORM_ROWS,
	},
	"OmniQuery Response Item": {
		"view_name": "Answers",
		"icon": "message-square",
		"description": "Each question with the answer given.",
		"columns": [
			(_("Question"), None, [("question_label", {})]),
			(_("Answer"), None, [("value_text", {}), ("value_numeric", {}), ("attachment_file", {})]),
		],
		"options": {**FORM_ROWS, "allow_reorder": 0, "allow_duplicate": 0},
	},
	"OmniQuery Option Item": {
		"view_name": "Choices",
		"icon": "list",
		"description": "The choices in the list, in the order they are offered.",
		"columns": [
			(_("Choice"), None, [("label_text", {})]),
			(_("Stored as"), WIDE, [("option_code", {"css_classes": MUTED})]),
			(_("Belongs to"), WIDE, [("parent_option", {"css_classes": MUTED})]),
		],
		"options": FORM_ROWS,
	},
}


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
