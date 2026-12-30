"""Sharing a project's results: choosing what its dashboard shows, and taking it away as an Excel file.

The client report is a Print Format on Dashboard, so Frappe's own print page and PDF serve it.
"""

import frappe
from frappe import _
from frappe.utils.xlsxutils import make_xlsx

from omniquery.api.results import readable_project
from omniquery.services.shared_results import (
	can_share,
	project_dashboard,
	share_survey,
	shareable_items,
	shared_dashboard,
	shared_results,
	shown_on,
)


@frappe.whitelist()
def get_shareable(survey_template: str) -> list[dict]:
	"""What can be shared of the survey, with a tick on what the project's dashboard shows now."""
	name = project_dashboard(_shared_by_user(survey_template))
	shown = shown_on(frappe.get_doc("Dashboard", name)).get(survey_template, []) if name else []
	return [{**item, "checked": item["value"] in shown} for item in shareable_items(survey_template)]


@frappe.whitelist(methods=["POST"])
def share(survey_template: str, items: list[str] | str) -> str | None:
	_shared_by_user(survey_template)
	return share_survey(survey_template, frappe.parse_json(items))


@frappe.whitelist()
def get_shared(dashboard: str) -> dict | None:
	"""For the dashboard page: is this a project's dashboard, and may this person change it?"""
	found = frappe.db.get_value("Dashboard", dashboard, ["name", "omniquery_project as project"], as_dict=True)
	if not found or not found.project or not frappe.has_permission("Dashboard", "read", found.name):
		return None
	return {**found, "can_share": can_share(found.project, frappe.session.user)}


@frappe.whitelist()
def count_interviews(filters: dict | str | None = None) -> dict:
	"""The number card. Anyone can send any filters, so the survey is checked every time."""
	survey = frappe.parse_json(filters or {}).get("survey")
	frappe.has_permission("OmniQuery Response", "read", throw=True)
	readable_project(survey)
	return {"value": shared_results(survey)["responses"], "fieldtype": "Int"}


@frappe.whitelist()
def download_excel(dashboard: str):
	report = shared_dashboard(dashboard)
	rows = [[_("Survey"), _("Section"), _("Question"), _("Answer"), _("People"), _("Percent"), _("People who answered")]]
	for survey in report["surveys"]:
		rows.append([survey["title"], "", _("Number of interviews"), "", survey["responses"], None, None])
		for question in survey["questions"]:
			start = [survey["title"], question["section"], question["label"]]
			if question["answered"] is None:
				rows.append([*start, _("Not shown, too few people answered"), None, None, None])
			for row in question["rows"]:
				count = _("Not shown") if row["count"] is None else row["count"]
				rows.append([*start, row["label"], count, row["share"], question["answered"]])
	frappe.response["type"] = "binary"
	frappe.response["filename"] = f"{dashboard}.xlsx"
	frappe.response["filecontent"] = make_xlsx(rows, _("Results"), column_widths=[30, 20, 45, 30, 10, 10, 20]).getvalue()


def _shared_by_user(survey_template) -> str:
	project = frappe.db.get_value("OmniQuery Template", survey_template, "project")
	if not can_share(project, frappe.session.user):
		frappe.throw(_("Not permitted to share these results"), frappe.PermissionError)
	return project
