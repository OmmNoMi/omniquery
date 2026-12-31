"""What a card in a list says beyond its own record: how much work is inside, and whose it is."""

import re
from html import unescape

import frappe
from frappe import _
from frappe.utils import add_days, date_diff, formatdate, getdate, now_datetime, nowdate, pretty_date, strip_html

from omniquery.api.survey import user_can_fill_in
from omniquery.permissions import (
	DESK_APP_ROLES, READ_PROJECT_ROLES, get_managed_projects, get_managed_workspaces, get_member_projects, get_reachable_projects, is_site_wide_reviewer, is_super_user,
)
from omniquery.services.schema_compiler import choice_wording, library_context, option_set_context

RESPONSE, TEMPLATE, PROJECT, WORKSPACE, SURVEYOR, QUESTION, OPTION_SET, AUDIT = (
	f"OmniQuery {kind}"
	for kind in ("Response", "Template", "Project", "Workspace", "Surveyor", "Question", "Option Set", "Supervisor Audit")
)
SHOWN_CHOICES = 6
MAX_CARDS = 500
SHOWN_PLACES = 3
ABOUT_LENGTH = 160
SOON = 14  # days
QUIET = 7  # days a published survey may go without its first answer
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
	"""What a survey's author looks for: can people answer it, are answers coming in, and what to do next."""
	user = frappe.session.user
	fields = [
		"name", "status", "docstatus", "project", "target_category", "version", "published_at", "modified", "amended_from",
		"is_public", "is_public_citizen_link", "allowed_roles", "allowed_users",
	]
	surveys = frappe.get_all(TEMPLATE, filters={"name": ["in", names]}, fields=fields)
	projects = _titles_of(TEMPLATE, names, "project", PROJECT, "project_name")
	in_projects = list({s.project for s in surveys if s.project})
	workspaces = _titles_of(PROJECT, in_projects, "workspace", WORKSPACE, "workspace_title") if _has_many_workspaces() else {}
	work, earlier = _work("survey_template", names), _left_in_earlier_versions(surveys)
	questions, sections = (_rows(kind, names) for kind in ("OmniQuery Template Question Reference", "OmniQuery Section"))
	languages, teams = _languages(TEMPLATE, names), _teams(in_projects)
	newer = {row.amended_from: row for row in frappe.get_list(
		TEMPLATE, filters={"amended_from": ["in", names], "docstatus": ["<", 2]}, fields=["amended_from", "version", "docstatus"], limit=0,
	)}
	runs, reviews, reads = _runs(user), _reviews(user), _reads(user)
	writes = _may(is_super_user(user), {*get_managed_projects(user), *get_member_projects(user, ["Project Admin"])})
	# a client or an analyst may also answer a survey open to everyone, but is not here to interview
	interviews = not set(frappe.get_roles(user)) & set(DESK_APP_ROLES)
	details = {}
	for s in surveys:
		n = s.name
		collectors = sum(m.project_role == "Project User" for m in teams.get(s.project, []))
		answers, own_waiting = work[n].pop("answers"), bool(work[n]["review_state"])
		left_in, left = earlier.get(n, ("", ""))
		pace, pace_state = work[n]["pace"], ""
		if not answers and not reads(s.project):
			work[n]["totals"] = ""  # none that this reader may see, which does not mean none came in
		elif not answers and s.status == "Published":
			pace, pace_state = _first_answer(s.published_at)
		shared = s.status == "Published" and s.is_public_citizen_link
		step = _survey_step(
			draft=s.docstatus == 0, published=s.status == "Published", questions=questions.get(n, 0),
			link=s.is_public_citizen_link, collectors=collectors or s.is_public, answers=answers,
			waiting=own_waiting or bool(left_in), quiet=pace_state == "Quiet", writes=writes(s.project),
			reviews=reviews(s.project), reads=reads(s.project), staffs=bool(s.project) and runs(s.project),
			collects=interviews and s.status == "Published" and user_can_fill_in(s, user),
		)
		details[n] = {
			**work[n],
			"pace": pace,
			"pace_state": pace_state,
			"review_state": work[n]["review_state"] if reviews(s.project) else "",  # a call to act, only for who can
			"earlier": left if reviews(s.project) else "",
			"review_in": n if own_waiting else left_in,  # whose answers "Review answers" opens
			"project": s.project,  # the "Add surveyors" and "Check the team" buttons open it
			"project_title": " · ".join(filter(None, [projects[n], workspaces.get(s.project)])),
			"asks": _asks(questions.get(n, 0), sections.get(n, 0)),
			"interviewed": _(s.target_category) if s.target_category not in (None, "", "All") else "",
			"languages": _first_few(languages.get(n, []), SHOWN_PLACES),
			"open_to": _open_to(s, collectors),
			# the form says so before it is published, and leads to the team after
			"needs_surveyors": "Yes" if s.project and not (collectors or s.is_public or s.is_public_citizen_link) else "",
			"can_staff": "Yes" if s.project and runs(s.project) else "",
			"version_text": _("Version {0}").format(s.version or 1),
			"since": _since(s),
			"newer": _newer(newer.get(n)),
			"next_step": step,
			# the icon buttons: none leads nowhere, and none repeats the next step
			"can_open": "Yes" if s.status != "Deprecated" and step != "Start an interview" else "",
			"can_share": "Yes" if shared and answers else "",
			"can_analyse": "Yes" if answers and reads(s.project) and step != "See results" else "",
			"can_browse": "Yes" if answers and step != "Review answers" else "",
		}
	return details


def _survey_step(
	*, draft, published, questions, link, collectors, answers, waiting, quiet, writes, reviews, reads, staffs, collects
) -> str:
	"""The one thing to do now, as the label of its button in card_layouts.py; empty when there is only waiting left."""
	if waiting and reviews:
		return "Review answers"
	if draft and writes:
		return "Check and publish" if questions else "Write questions"
	if published and not answers:
		if link:
			return "Copy the link"
		if staffs and not collectors:
			return "Add surveyors"
		if staffs and quiet:
			return "Check the team"
	if answers and reads:
		return "See results"
	return "Start an interview" if published and collects and not (writes or staffs) else ""


def _first_answer(published_at) -> tuple[str, str]:
	"""A published survey nobody has answered: still early, or "Quiet" long enough to ask why."""
	days = date_diff(nowdate(), published_at) if published_at else 0
	if days < QUIET:
		return _("Waiting for the first answer"), ""
	return _("No answers in {0} days").format(days), "Quiet"


def _left_in_earlier_versions(surveys) -> dict:
	"""Answers still to review in the versions a survey replaced: {survey: (the newest such version, in words)}."""
	before, step = {}, {s.name: s.amended_from for s in surveys if s.amended_from}
	while step := {n: older for n, older in step.items() if older}:
		rows = {r.name: r for r in frappe.get_list(
			TEMPLATE, filters={"name": ["in", list(set(step.values()))]}, fields=["name", "version", "amended_from"], limit=0,
		)}
		for n, older in step.items():
			if older in rows:
				before.setdefault(n, []).append(rows[older])
		step = {n: rows[older].amended_from for n, older in step.items() if older in rows}
	waiting = _answers("survey_template", list({r.name for older in before.values() for r in older}))[1] if before else {}
	left = {}
	for n, older in before.items():
		still = [r for r in older if waiting.get(r.name)]
		if len(still) == 1:
			left[n] = still[0].name, _("{0} to review in version {1}").format(waiting[still[0].name], still[0].version)
		elif still:
			left[n] = still[0].name, _("{0} to review in earlier versions").format(sum(waiting[r.name] for r in still))
	return left


def _work(field, names) -> dict:
	"""How the answers of each project or survey come in, and where their review stands."""
	answers, waiting = _answers(field, names)
	approved = _count(RESPONSE, field, names, {"survey_status": "Approved"})
	this_week = _count(RESPONSE, field, names, {
		"survey_status": ["!=", "Draft"], "creation": [">=", add_days(now_datetime(), -7)],
	})
	latest = _latest_answers(field, names)
	return {
		n: {
			"answers": answers.get(n, 0),
			**_progress([], answers.get(n, 0), waiting.get(n, 0)),
			"review_state": "Waiting" if waiting.get(n) else "",
			"pace": _pace(this_week.get(n, 0), latest.get(n)),
			"approved": _("{0} approved").format(approved[n]) if approved.get(n) else "",
		}
		for n in names
	}


def _may(everywhere, projects):
	return lambda project: everywhere or project in projects


def _runs(user):
	return _may(is_super_user(user), set(get_managed_projects(user)))


def _reviews(user):
	return _may(is_site_wide_reviewer(user), set(get_managed_projects(user)))


def _reads(user):
	return _may(is_site_wide_reviewer(user), set(get_reachable_projects(user, READ_PROJECT_ROLES)))


def _rows(child, names) -> dict:
	"""How many rows of a form table each survey has."""
	rows = frappe.get_all(
		child, filters={"parenttype": TEMPLATE, "parent": ["in", names]},
		fields=["parent", {"COUNT": "name", "as": "total"}], group_by="parent", order_by=None,
	)
	return {row.parent: row.total for row in rows}


def _asks(questions, sections) -> str:
	if not questions:
		return _("No questions yet")
	asked = _("1 question") if questions == 1 else _("{0} questions").format(questions)
	return _("{0} in {1} sections").format(asked, sections) if sections > 1 else asked


def _open_to(survey, collectors) -> str:
	"""Who can answer it, widest first; the same order as user_can_fill_in in api/survey.py."""
	if survey.is_public_citizen_link:
		return _("Anyone with the link")
	if survey.is_public:
		return _("All interviewers")
	if survey.allowed_users or survey.allowed_roles:
		return _("Some of the project team")
	if not collectors:
		return _("No surveyors yet")
	return _("1 surveyor") if collectors == 1 else _("{0} surveyors").format(collectors)


def _since(survey) -> str:
	if survey.docstatus == 0:
		return _("Changed {0}").format(pretty_date(survey.modified))
	return _("Published {0}").format(pretty_date(survey.published_at)) if survey.published_at else ""


def _newer(version) -> str:
	"""Where the work went on, so nobody keeps improving or sharing the wrong version."""
	if not version:
		return ""
	return (_("Version {0} is being prepared") if version.docstatus == 0 else _("Version {0} came after")).format(version.version)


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
	work = _work("project", names)
	counted = _count(RESPONSE, "project", names, {"survey_status": ["not in", NOT_COUNTED]})
	teams, languages = _teams(names), _languages(PROJECT, names)
	workspaces = _titles_of(PROJECT, names, "workspace", WORKSPACE, "workspace_title") if _has_many_workspaces() else {}
	dashboards, charts = _dashboards(names), _count("Dashboard Chart", "omniquery_project", names, {})
	builds, reviews, reads = _runs(user), _reviews(user), _reads(user)
	details = {}
	for p in projects:
		n = p.name
		team, answers = teams.get(n, []), work[n].pop("answers")
		time_left, time_state = _time_left(p.status, p.start_date, p.end_date, today)
		details[n] = {
			"place": " · ".join(filter(None, [p.grantor_organization, workspaces.get(n)])),
			"about": _about(p.description),
			"where": _places(p.district_scope),
			"languages": _first_few(languages.get(n, []), SHOWN_PLACES),
			**work[n],
			"review_state": work[n]["review_state"] if reviews(n) else "",
			**_project_progress(surveys.get(n, 0), answers, counted.get(n, 0), p.target_beneficiaries),
			"shared": _shared(n in dashboards, charts.get(n, 0), answers),
			"time_left": time_left,
			"time_state": time_state,
			"dates": _dates(p.start_date, p.end_date) or (_("No dates set") if p.status in OPEN_STATES else ""),
			"people": _people(team),
			"team_roles": _team_roles(team),
			"dashboard": dashboards.get(n, ""),
			"next_step": _next_step(
				is_open=p.status in OPEN_STATES,
				builds=builds(n), reviews=reviews(n), reads=reads(n),
				surveys=surveys.get(n, 0), published=published.get(n, 0),
				collectors=public.get(n, 0) or any(m.project_role == "Project User" for m in team),
				answers=answers, waiting=bool(work[n]["review_state"]), dashboard=n in dashboards,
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


def _languages(doctype, names) -> dict:
	languages = {}
	filters = {"parenttype": doctype, "parent": ["in", names]}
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


def _latest_answers(field, parents) -> dict:
	"""When the newest answer of each project or survey came in."""
	if not frappe.has_permission(RESPONSE, "read"):
		return {}
	rows = frappe.get_list(
		RESPONSE, filters={field: ["in", parents], "survey_status": ["!=", "Draft"]},
		fields=[field, {"MAX": "creation", "as": "latest"}], group_by=field, order_by=None, limit=0,
	)
	return {row[field]: row.latest for row in rows}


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
	return bool(frappe.has_permission(PROJECT, "read")) and len(set(frappe.get_list(PROJECT, pluck="workspace", limit=0))) > 1


def _dashboards(projects) -> dict:
	"""The shared dashboard of each project that has one the reader may open."""
	if not frappe.has_permission("Dashboard", "read"):
		return {}
	rows = frappe.get_list("Dashboard", filters={"omniquery_project": ["in", projects]}, fields=["name", "omniquery_project"], limit=0)
	return {row.omniquery_project: row.name for row in rows}


@frappe.whitelist()
def get_project_filters() -> list[dict]:
	# "between", not "<=": Frappe counts a date that is not set as before every other
	soon = ["between", ["2000-01-01", add_days(nowdate(), SOON)]]
	return _offer(PROJECT, [
		(_("Active"), {"status": "Active"}),
		(_("Needs review"), {"name": ["in", _to_review("project")]}),
		(_("Ending soon"), {"status": "Active", "end_date": soon}),
		(_("Draft"), {"status": "Draft"}),
	])


@frappe.whitelist()
def get_survey_filters() -> list[dict]:
	return _offer(TEMPLATE, [
		(_("In use"), {"status": ["!=", "Deprecated"]}),  # how the list opens (omniquery_lists.js)
		(_("Needs review"), {"name": ["in", _to_review("survey_template")]}),
		(_("No answers yet"), {"status": "Published", "name": ["in", _unanswered()]}),
		(_("Draft"), {"status": "Draft"}),
		(_("Not in use"), {"status": "Deprecated"}),
	])


def _offer(doctype, filters) -> list[dict]:
	"""The quick filters above a list, each with what it finds. One that would find nothing is left out."""
	counted = [
		{"label": label, "filters": wanted, "count": len(frappe.get_list(doctype, filters=wanted, pluck="name", limit=0))}
		for label, wanted in filters
	]
	return [f for f in counted if f["count"]]


def _unanswered() -> list[str]:
	"""Published surveys without an answer, among those whose answers the user may read."""
	reads = _reads(frappe.session.user)
	published = frappe.get_list(TEMPLATE, filters={"status": "Published"}, fields=["name", "project"], limit=0)
	names = [s.name for s in published if reads(s.project)]
	answers = _answers("survey_template", names)[0]
	return sorted(n for n in names if not answers.get(n))


def _to_review(field) -> list[str]:
	"""The projects or surveys with answers the user should review."""
	user, filters = frappe.session.user, {"survey_status": "Submitted"}
	if not is_site_wide_reviewer(user):
		filters["project"] = ["in", get_managed_projects(user)]
		if not filters["project"][1]:
			return []
	return sorted(filter(None, frappe.get_list(RESPONSE, filters=filters, pluck=field, group_by=field, order_by=None, limit=0)))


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


# What a person gives as an answer, in place of the names the kinds are stored under
KINDS = {
	"Choice (Single)": "Pick one", "Choice (Multi)": "Pick several", "Numerical": "Number", "Temporal": "Date",
	"Geographic": "Place (GPS)", "Text Input": "Words", "Duration": "Length of time", "SubTable": "Table",
	"Media": "Photo or recording",
}
CHOICE_KINDS = ("Choice (Single)", "Choice (Multi)")
# a number shown in a way of its own is better known by it
SHOWN_AS = {"Rating": "Rating", "Currency": "Amount of money", "Slider": "Number on a slider"}


def _question_details(names):
	"""What someone looks for in the library: is it the question I need, where is it asked, and is it ready."""
	fields = [
		"name", "docstatus", "status", "scope", "workspace", "field_category", "control_variant", "temporal_granularity",
		"question_version", "label_en", "options_json", "options_set", "validation_rules_json",
	]
	questions = frappe.get_all(QUESTION, filters={"name": ["in", names]}, fields=fields)
	readable = _readable(OPTION_SET, {q.options_set for q in questions if q.options_set})
	surveys, languages = _asked_in(names), _question_languages(questions)
	open_to, writes = _library_open_to(QUESTION, names), _writes_library(QUESTION)
	publishes = frappe.has_permission(QUESTION, "submit")
	newer = {row.amended_from: row for row in frappe.get_list(
		QUESTION, filters={"amended_from": ["in", names], "docstatus": ["<", 2]},
		fields=["amended_from", "question_version as version", "docstatus"], limit=0,
	)}
	details = {}
	for q in questions:
		used, (ready, missing) = surveys.get(q.name, []), languages[q.name]
		missing = [language for language in _needed(used) if language in missing] if used else []
		choices = choice_wording(q.options_json, q.options_set if q.options_set in readable else None)
		names_of = _language_names([*ready, *missing])
		step = _question_step(
			draft=q.status == "Draft", published=q.status == "Active",
			choices=bool(choices or q.options_set) or q.field_category not in CHOICE_KINDS,
			missing=bool(missing), writes=writes(q), publishes=publishes,
		)
		details[q.name] = {
			**_choices(choices),
			"kind": _kind(q),
			"used": _("In {0}").format(_surveys(len(used))) if used else _("Not in your surveys yet"),
			"used_in": _first_few([survey.title for survey in used], SHOWN_PLACES),
			"surveys": [survey.name for survey in used],  # the "Surveys" button opens these
			"languages": _first_few([names_of[code] for code in ready], SHOWN_PLACES),
			"untranslated": _("{0} missing").format(_first_few([names_of[code] for code in missing], SHOWN_PLACES)) if missing else "",
			"open_to": open_to[q.name],
			"version_text": _("Version {0}").format(q.question_version or 1),
			"newer": _newer(newer.get(q.name)),
			"next_step": step,
			# the icon buttons: none leads nowhere, and none repeats the next step
			"can_translate": "Yes" if writes(q) and q.status != "Inactive" and step != "Translate" else "",
			"can_browse": "Yes" if used else "",
		}
	return details


def _question_step(*, draft, published, choices, missing, writes, publishes) -> str:
	"""The one thing to do now, as the label of its button in card_layouts.py; empty when it is ready. A survey takes it in the
	survey's own form, while it is a draft."""
	if draft and writes:
		if not choices:
			return "Write the choices"
		return "Check and publish" if publishes else ""
	return "Translate" if published and missing and writes else ""


def _kind(question) -> str:
	if question.field_category == "Numerical" and question.control_variant in SHOWN_AS:
		return _(SHOWN_AS[question.control_variant])
	if question.field_category == "Temporal" and question.temporal_granularity == "Time":
		return _("Time")
	return _(KINDS.get(question.field_category, question.field_category))


def _asked_in(names) -> dict:
	"""{question: its surveys}, only those still in use and in the user's own list: whether another
	workspace asks a shared question is nobody's business here."""
	rows = frappe.get_all(
		"OmniQuery Template Question Reference", filters={"parenttype": TEMPLATE, "question": ["in", names]},
		fields=["question", "parent"], distinct=True, order_by=None,
	)
	if not rows or not frappe.has_permission(TEMPLATE, "read"):
		return {}
	surveys = frappe.get_list(
		TEMPLATE, filters={"name": ["in", list({row.parent for row in rows})], "status": ["!=", "Deprecated"]},
		fields=["name", "title", "project"], order_by="title", limit=0,
	)
	asked = {}
	for survey in surveys:
		for question in {row.question for row in rows if row.parent == survey.name}:
			asked.setdefault(question, []).append(survey)
	return asked


def _question_languages(questions, with_choice_lists=False) -> dict:
	"""{question: (languages it can be asked in, languages it cannot)}, by its own wording. The words of a
	choice list are translated on the list, and count only `with_choice_lists`."""
	texts = {q.name: [(text, library_context(q.name)) for text in _own_texts(q)] for q in questions}
	if with_choice_lists:
		for q in questions:
			if q.options_set and not q.options_json:
				texts[q.name] += [(str(text), option_set_context(q.options_set)) for text in choice_wording(None, q.options_set)]
	rows = frappe.get_all(
		"Translation", filters={"source_text": ["in", list({text for own in texts.values() for text, _context in own}) or [""]]},
		fields=["language", "source_text", "context"],
	)
	translated = {(row.language, row.source_text, row.context or "") for row in rows}
	languages = sorted({row.language for row in rows} | set(_survey_languages()))
	found = {}
	for name, own in texts.items():
		ready = [
			code for code in languages
			if all((code, text, context) in translated or (code, text, "") in translated for text, context in own)
		]
		found[name] = (ready, [code for code in languages if code not in ready])
	return found


def _own_texts(question) -> list[str]:
	unit = (frappe.parse_json(question.validation_rules_json) or {}).get("unit")
	texts = [question.label_en, *choice_wording(question.options_json, None), unit]
	return [str(text) for text in texts if text not in (None, "")]


def _survey_languages() -> list[str]:
	return frappe.get_all("OmniQuery Supported Language", filters={"language": ["!=", "en"]}, pluck="language", distinct=True, order_by=None)


def _needed(surveys) -> list[str]:
	"""The languages these surveys are asked in: a survey's own, else its project's."""
	own, projects = (
		_group_by_parent(doctype, [survey[field] for survey in surveys if survey[field]])
		for doctype, field in ((TEMPLATE, "name"), (PROJECT, "project"))
	)
	return sorted({code for survey in surveys for code in own.get(survey.name) or projects.get(survey.project) or [] if code != "en"})


def _group_by_parent(doctype, parents) -> dict:
	found = {}
	filters = {"parenttype": doctype, "parent": ["in", parents]}
	for row in frappe.get_all("OmniQuery Supported Language", filters=filters, fields=["parent", "language"]):
		found.setdefault(row.parent, []).append(row.language)
	return found


def _language_names(codes) -> dict:
	rows = frappe.get_all("Language", filters={"name": ["in", codes]}, fields=["name", "language_name"])
	return {**{code: code for code in codes}, **{row.name: _(row.language_name) for row in rows}}


def _library_open_to(doctype, names) -> dict:
	"""Who can use each question or choice list, by name instead of by level."""
	fields = {"Workspace": ("workspace", WORKSPACE, "workspace_title"), "Project": ("project", PROJECT, "project_name"), "Survey": ("survey_template", TEMPLATE, "title")}
	scopes = dict(frappe.get_all(doctype, filters={"name": ["in", names]}, fields=["name", "scope"], as_list=True))
	open_to = {}
	for scope, link in fields.items():
		of_scope = [n for n in names if scopes[n] == scope]
		if of_scope:
			open_to.update(_titles_of(doctype, of_scope, *link))
	return {n: _("Every workspace") if scopes[n] == "Platform" else open_to.get(n, "") for n in names}


def _writes_library(doctype):
	"""Who may change it: the platform's team everything, a workspace's manager what belongs to that workspace (_can_library)."""
	user = frappe.session.user
	if not frappe.has_permission(doctype, "write"):
		return lambda record: False
	everywhere, own = is_super_user(user), set(get_managed_workspaces(user))
	return lambda record: everywhere or (record.scope != "Platform" and record.workspace in own)


@frappe.whitelist()
def get_question_filters() -> list[dict]:
	details = _question_details(frappe.get_list(QUESTION, filters={"status": ["!=", "Inactive"]}, pluck="name", limit=0))
	unused, untranslated = (
		sorted(name for name, card in details.items() if is_open(card))
		for is_open in (lambda card: not card["surveys"], lambda card: card["untranslated"])
	)
	return _offer(QUESTION, [
		(_("In use"), {"status": ["!=", "Inactive"]}),  # how the list opens (omniquery_lists.js)
		(_("Draft"), {"status": "Draft"}),
		(_("Not in a survey"), {"name": ["in", unused]}),
		(_("Needs translation"), {"name": ["in", untranslated]}),
		(_("Not in use"), {"status": "Inactive"}),
	])


def _option_set_details(names):
	questions = {}
	for row in frappe.get_list(QUESTION, filters={"options_set": ["in", names], "status": ["!=", "Inactive"]}, fields=["name", "options_set"], limit=0):
		questions[row.options_set] = questions.get(row.options_set, 0) + 1
	open_to = _library_open_to(OPTION_SET, names)
	return {
		name: {
			**_choices(choice_wording(None, name)),
			"used": _in_questions(questions.get(name, 0)),
			"open_to": open_to[name],
			"can_browse": "Yes" if questions.get(name) else "",
		}
		for name in names
	}


def _in_questions(n) -> str:
	if not n:
		return _("Not in your questions yet")
	return _("In 1 question") if n == 1 else _("In {0} questions").format(n)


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
