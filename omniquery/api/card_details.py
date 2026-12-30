"""What a card in a list says beyond its own record: how much work is inside, and whose it is."""

import re
from html import unescape

import frappe
from frappe import _
from frappe.utils import add_days, date_diff, formatdate, getdate, now_datetime, nowdate, pretty_date, strip_html

from omniquery.permissions import READ_PROJECT_ROLES, get_managed_projects, get_reachable_projects, is_site_wide_reviewer, is_super_user
from omniquery.services.schema_compiler import choice_wording

RESPONSE, TEMPLATE, PROJECT, WORKSPACE, SURVEYOR, QUESTION, OPTION_SET, AUDIT = (
	f"OmniQuery {kind}"
	for kind in ("Response", "Template", "Project", "Workspace", "Surveyor", "Question", "Option Set", "Supervisor Audit")
)
SHOWN_CHOICES = 6
MAX_CARDS = 500
SHOWN_PLACES = 3
ABOUT_LENGTH = 160
SOON = 14  # days
OPEN_STATES = ("Draft", "Active")
# not collected yet, or turned down: neither brings a project nearer its target
NOT_COUNTED = ("Draft", "Rejected")


@frappe.whitelist()
def get_card_details(doctype: str, names: str | list) -> dict:
	"""{record: {value: text}} for one page of a list. Every number counts only what the user may list."""
	names = frappe.parse_json(names)
	if doctype not in DETAILS or len(names) > MAX_CARDS:
		frappe.throw(_("Not a list of OmniQuery cards"))
	names = frappe.get_list(doctype, filters={"name": ["in", names]}, pluck="name", limit=0)
	return DETAILS[doctype](names) if names else {}


def _survey_details(names):
	answers, waiting = _answers("survey_template", names)
	projects = _titles_of(TEMPLATE, names, "project", PROJECT, "project_name")
	return {n: {**_progress([], answers.get(n, 0), waiting.get(n, 0)), "project_title": projects[n]} for n in names}


def _answer_details(names):
	projects = _titles_of(RESPONSE, names, "project", PROJECT, "project_name")
	surveyors = _titles_of(RESPONSE, names, "surveyor", SURVEYOR, "surveyor_name")
	return {n: {"project_title": projects[n], "collected_by": surveyors[n]} for n in names}


def _titles_of(doctype, names, field, target, title) -> dict:
	"""The title of what each record links to. `names` are records the user may list; the title is all they get of the link."""
	links = dict(frappe.get_all(doctype, filters={"name": ["in", names]}, fields=["name", field], as_list=True))
	titles = dict(frappe.get_all(target, filters={"name": ["in", list(set(links.values()))]}, fields=["name", title], as_list=True))
	return {n: titles.get(links[n]) or "" for n in names}


def _project_details(names):
	"""What a project's manager looks for: how far, how long still, who, and what to do next."""
	user, today = frappe.session.user, getdate(nowdate())
	fields = [
		"name", "status", "workspace", "grantor_organization", "start_date", "end_date", "target_beneficiaries",
		"description", "district_scope",
	]
	projects = frappe.get_all(PROJECT, filters={"name": ["in", names]}, fields=fields)
	surveys = _count(TEMPLATE, "project", names, {"docstatus": ["<", 2]})
	published = _count(TEMPLATE, "project", names, {"docstatus": 1, "status": "Published"})
	public = _count(TEMPLATE, "project", names, {"docstatus": 1, "status": "Published", "is_public": 1})
	answers, waiting = _answers("project", names)
	counted = _count(RESPONSE, "project", names, {"survey_status": ["not in", NOT_COUNTED]})
	approved = _count(RESPONSE, "project", names, {"survey_status": "Approved"})
	this_week = _count(RESPONSE, "project", names, {
		"survey_status": ["!=", "Draft"], "creation": [">=", add_days(now_datetime(), -7)],
	})
	latest = _latest_answers(names)
	teams, languages = _teams(names), _languages(names)
	workspaces = _titles_of(PROJECT, names, "workspace", WORKSPACE, "workspace_title") if _has_many_workspaces() else {}
	dashboards, charts = _dashboards(names), _count("Dashboard Chart", "omniquery_project", names, {})
	reviews = set(names) if is_site_wide_reviewer(user) else set(get_managed_projects(user))
	builds = set(names) if is_super_user(user) else set(get_managed_projects(user))
	reads = reviews | set(get_reachable_projects(user, READ_PROJECT_ROLES))
	details = {}
	for p in projects:
		n = p.name
		team = teams.get(n, [])
		time_left, time_state = _time_left(p.status, p.start_date, p.end_date, today)
		details[n] = {
			"place": " · ".join(filter(None, [p.grantor_organization, workspaces.get(n)])),
			"about": _about(p.description),
			"where": _places(p.district_scope),
			"languages": _first_few(languages.get(n, []), SHOWN_PLACES),
			**_project_progress(surveys.get(n, 0), answers.get(n, 0), counted.get(n, 0), p.target_beneficiaries),
			"to_review": _progress([], answers.get(n, 0), waiting.get(n, 0))["to_review"],
			"pace": _pace(this_week.get(n, 0), latest.get(n)),
			"approved": _("{0} approved").format(approved[n]) if approved.get(n) else "",
			"shared": _shared(n in dashboards, charts.get(n, 0), answers.get(n, 0)),
			"review_state": "Waiting" if waiting.get(n) else "",
			"time_left": time_left,
			"time_state": time_state,
			"dates": _dates(p.start_date, p.end_date) or (_("No dates set") if p.status in OPEN_STATES else ""),
			"people": _people(team),
			"team_roles": _team_roles(team),
			"dashboard": dashboards.get(n, ""),
			"next_step": _next_step(
				is_open=p.status in OPEN_STATES,
				builds=n in builds, reviews=n in reviews, reads=n in reads,
				surveys=surveys.get(n, 0), published=published.get(n, 0),
				collectors=public.get(n, 0) or any(m.project_role == "Project User" for m in team),
				answers=answers.get(n, 0), waiting=waiting.get(n, 0), dashboard=n in dashboards,
			),
		}
	return details


def _next_step(*, is_open, builds, reviews, reads, surveys, published, collectors, answers, waiting, dashboard) -> str:
	"""The one thing to do now, as the label of its button in card_layouts.py; empty when there is only waiting left."""
	if reviews and waiting:
		return "Review answers"
	if is_open and builds:
		if not surveys:
			return "Add a survey"
		if not published:
			return "Publish a survey"
		if not collectors and not answers:
			return "Add surveyors"
	if dashboard:
		return "Open dashboard"
	return "See results" if reads and answers else ""


def _project_progress(surveys, answers, counted, target) -> dict:
	inside = [_surveys(surveys) if surveys else _("No surveys yet")]
	if target and surveys:
		inside.append(_("{0} of {1} answers").format(counted, target))
	elif answers:
		inside.append(_("{0} answer").format(answers) if answers == 1 else _("{0} answers").format(answers))
	return {"progress": f"{counted * 100 // target}%" if target and surveys else "", "totals": " · ".join(inside)}


def _time_left(status, start, end, today) -> tuple[str, str]:
	"""The time in words, and whether to worry: "Late", "Soon" or nothing."""
	if status not in OPEN_STATES:
		return (_("Ended {0}").format(formatdate(end)) if end else ""), ""
	if start and date_diff(start, today) > 0:
		days = date_diff(start, today)
		return _("Starts tomorrow") if days == 1 else _("Starts in {0} days").format(days), ""
	if not end:
		return (_("No end date") if status == "Active" else ""), ""
	days = date_diff(end, today)
	if days < 0:
		return _("1 day late") if days == -1 else _("{0} days late").format(-days), "Late"
	if days == 0:
		return _("Ends today"), "Soon"
	return _("1 day left") if days == 1 else _("{0} days left").format(days), "Soon" if days <= SOON else ""


def _teams(names) -> dict:
	teams = {}
	filters = {"parenttype": PROJECT, "parent": ["in", names]}
	for member in frappe.get_all("OmniQuery Project Member", filters=filters, fields=["parent", "user", "project_role"], order_by="idx"):
		teams.setdefault(member.parent, []).append(member)
	return teams


def _people(team) -> str:
	"""Who runs it, and how many work with them."""
	if not team:
		return _("No team yet")
	roles = ("Project Manager", "Project Admin")
	lead = min(team, key=lambda m: roles.index(m.project_role) if m.project_role in roles else len(roles))
	size = len({m.user for m in team})
	if lead.project_role not in roles and size > 1:
		return _("{0} people").format(size)
	name, others = frappe.utils.get_fullname(lead.user), size - 1
	if not others:
		return name
	return _("{0} and 1 other").format(name) if others == 1 else _("{0} and {1} others").format(name, others)


# What each role is called on a card: one of them, several of them
ROLE_WORDS = {
	"Project Admin": ("{0} admin", "{0} admins"),
	"Project Manager": ("{0} manager", "{0} managers"),
	"Project Analyst": ("{0} analyst", "{0} analysts"),
	"Project User": ("{0} surveyor", "{0} surveyors"),
	"Project Viewer": ("{0} viewer", "{0} viewers"),
}


def _team_roles(team) -> str:
	"""Who does what, in the order the work runs: "1 manager · 3 surveyors"."""
	counts = {role: sum(m.project_role == role for m in team) for role in ROLE_WORDS}
	return " · ".join(_(ROLE_WORDS[role][n > 1]).format(n) for role, n in counts.items() if n)


def _about(description) -> str:
	"""The start of the objectives, as plain words."""
	words = " ".join(unescape(strip_html((description or "").replace("<", " <"))).split())
	return words if len(words) <= ABOUT_LENGTH else words[:ABOUT_LENGTH].rsplit(" ", 1)[0] + "…"


def _places(scope) -> str:
	return _first_few([place.strip() for place in re.split(r"[,;\n]", scope or "") if place.strip()], SHOWN_PLACES)


def _languages(names) -> dict:
	languages = {}
	filters = {"parenttype": PROJECT, "parent": ["in", names]}
	fields = ["parent", "language", "language_name"]
	for row in frappe.get_all("OmniQuery Supported Language", filters=filters, fields=fields, order_by="idx"):
		languages.setdefault(row.parent, []).append(_(row.language_name or row.language))
	return languages


def _dates(start, end) -> str:
	if start and end:
		return f"{formatdate(start)} – {formatdate(end)}"
	if start:
		return _("From {0}").format(formatdate(start))
	return _("Until {0}").format(formatdate(end)) if end else ""


def _latest_answers(projects) -> dict:
	"""When the newest answer of each project came in."""
	if not frappe.has_permission(RESPONSE, "read"):
		return {}
	rows = frappe.get_list(
		RESPONSE, filters={"project": ["in", projects], "survey_status": ["!=", "Draft"]},
		fields=["project", {"MAX": "creation", "as": "latest"}], group_by="project", order_by=None, limit=0,
	)
	return {row.project: row.latest for row in rows}


def _pace(this_week, latest) -> str:
	"""Whether the fieldwork is moving."""
	if not latest:
		return ""
	if this_week:
		return _("{0} this week, latest {1}").format(this_week, pretty_date(latest))
	return _("Last answer {0}").format(pretty_date(latest))


def _shared(dashboard, charts, answers) -> str:
	"""What the client can already look at."""
	if not dashboard:
		return _("No dashboard yet") if answers else ""
	if not charts:
		return _("Dashboard shared")
	return _("Dashboard with 1 chart") if charts == 1 else _("Dashboard with {0} charts").format(charts)


def _has_many_workspaces() -> bool:
	"""Naming the workspace helps only a reader who sees projects of several."""
	return len(set(frappe.get_list(PROJECT, pluck="workspace", limit=0))) > 1


def _dashboards(projects) -> dict:
	"""The shared dashboard of each project that has one the reader may open."""
	if not frappe.has_permission("Dashboard", "read"):
		return {}
	rows = frappe.get_list("Dashboard", filters={"omniquery_project": ["in", projects]}, fields=["name", "omniquery_project"], limit=0)
	return {row.omniquery_project: row.name for row in rows}


@frappe.whitelist()
def get_project_filters() -> list[dict]:
	"""The quick filters above the projects. One that would find nothing is left out."""
	user = frappe.session.user
	offered = [(_("Active"), {"status": "Active"})]
	if waiting := _projects_to_review(user):
		offered.append((_("Needs review"), {"name": ["in", waiting]}))
	# "between", not "<=": Frappe counts a date that is not set as before every other
	soon = ["between", ["2000-01-01", add_days(nowdate(), SOON)]]
	offered.append((_("Ending soon"), {"status": "Active", "end_date": soon}))
	offered.append((_("Draft"), {"status": "Draft"}))
	counted = [{"label": label, "filters": filters, "count": _how_many(filters)} for label, filters in offered]
	return [f for f in counted if f["count"]]


def _projects_to_review(user) -> list[str]:
	filters = {"survey_status": "Submitted"}
	if not is_site_wide_reviewer(user):
		filters["project"] = ["in", get_managed_projects(user)]
		if not filters["project"][1]:
			return []
	found = frappe.get_list(RESPONSE, filters=filters, pluck="project", group_by="project", order_by=None, limit=0)
	return sorted(filter(None, found))


def _how_many(filters) -> int:
	return len(frappe.get_list(PROJECT, filters=filters, pluck="name", limit=0))


def _workspace_details(names):
	projects = _group(frappe.get_list(PROJECT, filters={"workspace": ["in", names]}, fields=["name", "workspace"], limit=0))
	answers, waiting = _answers("project", [p for group in projects.values() for p in group])
	admins = dict(frappe.get_all(WORKSPACE, filters={"name": ["in", names]}, fields=["name", "workspace_admin"], as_list=True))
	return {
		n: {
			**_progress([_projects(len(projects.get(n, [])))], *(sum(c.get(p, 0) for p in projects.get(n, [])) for c in (answers, waiting))),
			"run_by": frappe.utils.get_fullname(admins[n]) if admins[n] else "",
		}
		for n in names
	}


def _question_details(names):
	questions = frappe.get_all(QUESTION, filters={"name": ["in", names]}, fields=["name", "options_json", "options_set"])
	readable = _readable(OPTION_SET, {q.options_set for q in questions if q.options_set})
	return {
		q.name: _choices(choice_wording(q.options_json, q.options_set if q.options_set in readable else None))
		for q in questions
	}


def _option_set_details(names):
	return {name: _choices(choice_wording(None, name)) for name in names}


def _audit_details(names):
	audits = frappe.get_all(AUDIT, filters={"name": ["in", names]}, fields=["name", "survey_response", "supervisor"])
	answers = _titles_of(AUDIT, names, "survey_response", RESPONSE, "title")
	return {
		a.name: {"answer_title": answers[a.name], "reviewed_by": frappe.utils.get_fullname(a.supervisor)} for a in audits
	}


DETAILS = {
	RESPONSE: _answer_details, TEMPLATE: _survey_details, PROJECT: _project_details, WORKSPACE: _workspace_details,
	QUESTION: _question_details, OPTION_SET: _option_set_details, AUDIT: _audit_details,
}


def _readable(doctype, names) -> set:
	return set(frappe.get_list(doctype, filters={"name": ["in", list(names)]}, pluck="name", limit=0)) if names else set()


def _choices(words) -> dict:
	"""The first few choices, enough to recognise the list."""
	return {"choices": _first_few(words, SHOWN_CHOICES)}


def _first_few(words, how_many) -> str:
	more = len(words) - how_many
	shown = ", ".join(str(word) for word in words[:how_many])
	return _("{0} and {1} more").format(shown, more) if more > 0 else shown


def _group(projects) -> dict:
	groups = {}
	for project in projects:
		groups.setdefault(project.workspace, []).append(project.name)
	return groups


def _answers(field, parents) -> tuple[dict, dict]:
	"""How many answers came in, and how many of them wait for a reviewer. A draft is not an answer yet."""
	return (
		_count(RESPONSE, field, parents, {"survey_status": ["!=", "Draft"]}),
		_count(RESPONSE, field, parents, {"survey_status": "Submitted"}),
	)


def _count(doctype, field, parents, filters) -> dict:
	if not parents or not frappe.has_permission(doctype, "read"):
		return {}
	rows = frappe.get_list(
		doctype, filters={**filters, field: ["in", parents]}, fields=[field, {"COUNT": "name", "as": "total"}],
		group_by=field, order_by=None, limit=0,
	)
	return {row[field]: row.total for row in rows}


def _progress(inside: list[str], answers: int, waiting: int) -> dict:
	reviewed = _("All reviewed") if answers else ""
	return {
		"totals": " · ".join([*inside, _("{0} answer").format(answers) if answers == 1 else _("{0} answers").format(answers)]),
		"to_review": _("{0} to review").format(waiting) if waiting else reviewed,
	}


def _surveys(n):
	return _("{0} survey").format(n) if n == 1 else _("{0} surveys").format(n)


def _projects(n):
	return _("{0} project").format(n) if n == 1 else _("{0} projects").format(n)
