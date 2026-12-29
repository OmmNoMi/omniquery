"""What a card in a list says beyond its own record: how much work is inside, and whose it is."""

import frappe
from frappe import _

from omniquery.services.schema_compiler import choice_wording

RESPONSE, TEMPLATE, PROJECT, WORKSPACE, SURVEYOR, QUESTION, OPTION_SET, AUDIT = (
	f"OmniQuery {kind}"
	for kind in ("Response", "Template", "Project", "Workspace", "Surveyor", "Question", "Option Set", "Supervisor Audit")
)
SHOWN_CHOICES = 6
MAX_CARDS = 500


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
	surveys = _count(TEMPLATE, "project", names, {"docstatus": ["<", 2]})
	answers, waiting = _answers("project", names)
	return {n: _progress([_surveys(surveys.get(n, 0))], answers.get(n, 0), waiting.get(n, 0)) for n in names}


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
	more = len(words) - SHOWN_CHOICES
	shown = ", ".join(str(word) for word in words[:SHOWN_CHOICES])
	return {"choices": _("{0} and {1} more").format(shown, more) if more > 0 else shown}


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
