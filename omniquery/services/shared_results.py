"""What a project shows people outside its team: one dashboard, which the client report and Excel file follow.

The dashboard's charts and cards are the only record of what is shared. Each names its survey and question
in filters_json, and the figures are worked out when somebody looks. The Desk roles behind a project have
no right to save a Dashboard, so api/dashboards.py checks `can_share` before anything is written here.
"""

import json
import re

import frappe
from frappe import _
from frappe.utils import cint, fmt_money, formatdate

from omniquery.permissions import get_managed_projects, get_reachable_projects, is_site_wide_reviewer
from omniquery.services.results import question_kind, questions_in_order, survey_results, without_small_groups
from omniquery.services.schema_compiler import build_schema_dictionary

PROJECT, TEMPLATE, RESPONSE = "OmniQuery Project", "OmniQuery Template", "OmniQuery Response"
CHART, CARD = "Dashboard Chart", "Number Card"
SOURCE = "OmniQuery Shared Results"
COUNT_METHOD = "omniquery.api.dashboards.count_interviews"
SHARE_PROJECT_ROLES = ("Project Admin", "Project Manager")
# what can be shared besides the questions; no question code starts with a colon
COUNT, OVER_TIME = ":count", ":over_time"
CHART_KINDS = ("choice", "choices", "number", "rating")
SMALLEST_GROUP = 5


def can_share(project: str | None, user: str) -> bool:
	if not project:
		return False
	return (
		is_site_wide_reviewer(user)
		or project in get_managed_projects(user)
		or project in get_reachable_projects(user, SHARE_PROJECT_ROLES)
	)


def smallest_group(project: str | None) -> int:
	return cint(frappe.db.get_value(PROJECT, project, "smallest_group")) if project else SMALLEST_GROUP


def project_dashboard(project: str | None) -> str | None:
	return frappe.db.get_value("Dashboard", {"omniquery_project": project}) if project else None


def survey_schema(survey: str) -> dict:
	template = frappe.get_doc(TEMPLATE, survey)
	return json.loads(template.compiled_schema_json) if template.compiled_schema_json else build_schema_dictionary(template)


# Reading


def shared_results(survey: str, questions=()) -> dict:
	"""The figures of these questions as anyone outside the team sees them. The caller checks access."""
	project = frappe.db.get_value(TEMPLATE, survey, "project")
	approved_only = frappe.db.get_value(PROJECT, project, "shared_answers") == "Approved only"
	schema = survey_schema(survey)
	asked = [q for q in schema.get("questions") or [] if q.get("question_code") in questions]
	results = survey_results(survey, {**schema, "questions": asked}, status="Approved" if approved_only else None)
	return without_small_groups(results, smallest_group(project))


def shared_dashboard(name: str) -> dict:
	"""Everything on a project's dashboard, survey by survey, for the client report and the Excel file."""
	dashboard = frappe.get_doc("Dashboard", name)
	dashboard.check_permission("read")
	project = dashboard.omniquery_project and frappe.db.get_value(
		PROJECT, dashboard.omniquery_project, ["name", "project_name", "grantor_organization", "shared_answers"], as_dict=True
	)
	if not project:
		frappe.throw(_("This report is for the dashboard of an OmniQuery project."))
	surveys = []
	for survey, items in shown_on(dashboard).items():
		template = frappe.db.get_value(TEMPLATE, survey, ["title", "project"], as_dict=True)
		# a record pointed at another project's survey shows nothing of it
		if not template or template.project != project.name:
			continue
		results = shared_results(survey, items)
		surveys.append({
			**results,
			"title": template.title,
			"over_time": period_rows(results["over_time"]) if OVER_TIME in items else [],
			"questions": [{**q, "rows": answer_rows(q)} for q in results["questions"]],
		})
	return {"project": project, "surveys": surveys}


def answer_rows(question: dict) -> list[dict]:
	"""Each answer in words, how many gave it and their share in percent. A hidden count is None."""
	bars = list(question.get("bars") or [])
	if question.get("other"):
		bars.append({"label": _("Other"), "count": question["other"]})
	return [
		{
			"label": bar_words(bar),
			"count": bar["count"],
			"share": None if bar["count"] is None else round(bar["count"] / question["answered"] * 100),
		}
		for bar in bars
	]


def period_rows(over_time: dict) -> list[dict]:
	"""How many interviews each day, month or year had."""
	wording = {"Daily": None, "Monthly": "MMM yyyy", "Yearly": "yyyy"}[over_time["timegrain"]]
	return [{"label": formatdate(p["date"], wording), "count": p["count"]} for p in over_time["periods"]]


def bar_words(bar: dict) -> str:
	if "label" in bar:
		return bar["label"]
	low, high = (fmt_money(value, precision=_places(value)) for value in (bar["from"], bar["to"]))
	return _("{0} to below {1}").format(low, high) if bar.get("below") else low


def _places(value) -> int:
	return len(f"{value:.2f}".rstrip("0").split(".")[1])


# Choosing what is shared


def shown_on(dashboard) -> dict[str, list[str]]:
	"""{survey: [items]} in the order of the dashboard."""
	shown = {}
	for survey, item in [*_ours(dashboard, CARD).values(), *_ours(dashboard, CHART).values()]:
		shown.setdefault(survey, []).append(item)
	return shown


def shareable_items(survey: str) -> list[dict]:
	"""What can be shared of a survey. Written answers, dates and tables are left out: each is one person's."""
	questions = [q for q in questions_in_order(survey_schema(survey)) if question_kind(q) in CHART_KINDS]
	return [
		{"value": COUNT, "label": _("Number of interviews")},
		{"value": OVER_TIME, "label": _("Interviews over time")},
		*({"value": q["question_code"], "label": q.get("label") or q["question_code"]} for q in questions),
	]


def share_survey(survey: str, items) -> str | None:
	"""Make the project's dashboard show exactly these items of the survey. The other surveys on it stay.

	Returns the dashboard, or None when nothing is shared any more.
	"""
	survey = frappe.get_doc(TEMPLATE, survey)
	offered = {item["value"]: item["label"] for item in shareable_items(survey.name)}
	wanted = [item for item in offered if item in items]
	name = project_dashboard(survey.project)
	if not name and not wanted:
		return None
	dashboard = frappe.get_doc("Dashboard", name) if name else _new_dashboard(survey.project)
	unshared = []
	for doctype, table, link in ((CARD, "cards", "card"), (CHART, "charts", "chart")):
		# a record that stays keeps what the team changed on it, such as its width or type
		kept = {item: record for record, (of, item) in _ours(dashboard, doctype).items() if of == survey.name}
		unshared += [(doctype, record) for item, record in kept.items() if item not in wanted]
		gone = {record for item, record in kept.items() if item not in wanted}
		dashboard.set(table, [row for row in dashboard.get(table) if row.get(link) not in gone])
		for item in wanted:
			if (item == COUNT) == (doctype == CARD) and item not in kept:
				record = _new_record(doctype, survey, item, offered[item])
				dashboard.append(table, {link: record, **({} if doctype == CARD else {"width": "Full" if item == OVER_TIME else "Half"})})
	if dashboard.charts or dashboard.cards:
		dashboard.save(ignore_permissions=True)
	else:
		frappe.delete_doc("Dashboard", dashboard.name, ignore_permissions=True)
	for doctype, record in unshared:
		frappe.delete_doc(doctype, record, ignore_permissions=True)
	return dashboard.name if dashboard.charts or dashboard.cards else None


def stop_sharing(project: str):
	"""Take the project's dashboard away with the project."""
	for doctype in ("Dashboard", CHART, CARD):
		for name in frappe.get_all(doctype, filters={"omniquery_project": project}, pluck="name"):
			frappe.delete_doc(doctype, name, ignore_permissions=True, force=True)


def _ours(dashboard, doctype) -> dict[str, tuple[str, str]]:
	"""{record: (survey, item)} for the charts or cards that show results, in their order on the dashboard."""
	names = [row.card if doctype == CARD else row.chart for row in dashboard.get("cards" if doctype == CARD else "charts")]
	made_here = {"method": COUNT_METHOD} if doctype == CARD else {"source": SOURCE}
	filters = {"name": ["in", names or [None]], "omniquery_project": dashboard.omniquery_project, **made_here}
	found = dict(frappe.get_all(doctype, filters=filters, fields=["name", "filters_json"], as_list=True))
	ours = {}
	for name in names:
		if name in found:
			chosen = frappe.parse_json(found[name] or "{}")
			ours[name] = (chosen.get("survey"), COUNT if doctype == CARD else chosen.get("show"))
	return ours


def _new_dashboard(project):
	title = frappe.db.get_value(PROJECT, project, "project_name") or project
	name = _free_name("Dashboard", [title, f"{title} ({project})"])
	return frappe.get_doc({"doctype": "Dashboard", "dashboard_name": name, "omniquery_project": project})


def _new_record(doctype, survey, item, label) -> str:
	shared = {"doctype": doctype, "document_type": RESPONSE, "omniquery_project": survey.project, "is_public": 1}
	if doctype == CARD:
		record = {
			"label": _("Interviews, {0}").format(survey.title)[:140],
			"type": "Custom",
			"method": COUNT_METHOD,
			"filters_json": json.dumps({"survey": survey.name}),
			"show_percentage_stats": 0,
		}
	else:
		# a chart's name is its title and must be free on the whole site
		project_name = frappe.db.get_value(PROJECT, survey.project, "project_name")
		record = {
			"chart_name": _free_name(CHART, [label, f"{label} · {survey.title}", f"{label} · {survey.title} · {project_name}"]),
			"chart_type": "Custom",
			"source": SOURCE,
			"type": "Bar",
			"filters_json": json.dumps({"survey": survey.name, "show": item}),
			"empty_state_message": _("Nothing to show yet. Results appear once enough people have answered."),
		}
	return frappe.get_doc({**shared, **record}).insert(ignore_permissions=True).name


def _free_name(doctype, wordings) -> str:
	wordings = [re.sub('[<>"]', "", wording) for wording in wordings]  # not allowed in a name, or unsafe in a title
	for wording in wordings:
		if not frappe.db.exists(doctype, wording[:140]):
			return wording[:140]
	number = 2
	while frappe.db.exists(doctype, f"{wordings[-1][:130]} ({number})"):
		number += 1
	return f"{wordings[-1][:130]} ({number})"
