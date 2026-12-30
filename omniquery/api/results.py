"""The answers to a survey as totals, for the people who may read them."""

import frappe
from frappe import _
from frappe.query_builder import functions as fn

from omniquery.permissions import (
	EXPORT_PROJECT_ROLES,
	READ_PROJECT_ROLES,
	get_managed_workspaces,
	get_reachable_projects,
	is_site_wide_reviewer,
	permitted_projects,
)
from omniquery.services.results import earlier_versions, survey_results, without_small_groups
from omniquery.services.shared_results import can_share, project_dashboard, smallest_group, survey_schema

RESPONSE, TEMPLATE = "OmniQuery Response", "OmniQuery Template"


@frappe.whitelist()
def get_surveys() -> list[dict]:
	"""The surveys whose results the user may read, the most answered first, each with its project's name.

	A project viewer cannot open the Project or Survey lists, so a Link field on the page would find nothing.
	"""
	frappe.has_permission(RESPONSE, "read", throw=True)
	if _runs_an_empty_workspace(frappe.session.user):
		return []
	projects = permitted_projects(None, READ_PROJECT_ROLES, _("Not permitted to view these results"))
	filters = {"docstatus": ["!=", 0], **({} if projects is None else {"project": ["in", projects]})}
	surveys = frappe.get_all(
		TEMPLATE,
		filters=filters,
		fields=["name", "title", "version", "amended_from", "project", "project.project_name"],
		order_by="creation desc",
	)
	counts = _response_counts([s.name for s in surveys])
	for survey in surveys:
		survey.responses = counts.get(survey.name, 0)
	return sorted(surveys, key=lambda s: -_with_replaced(s.name, surveys))


def _with_replaced(survey, surveys) -> int:
	"""The answers of a survey and of the versions it replaced, so that the version in use comes first."""
	by_name, total = {s.name: s for s in surveys}, 0
	while survey in by_name:
		found = by_name.pop(survey)
		total, survey = total + found.responses, found.amended_from
	return total


@frappe.whitelist()
def get_results(
	survey_template: str,
	status: str | None = None,
	from_date: str | None = None,
	to_date: str | None = None,
	with_earlier: bool = False,
) -> dict:
	"""See services/results.py. status, from_date and to_date narrow the answers counted.

	with_earlier adds the answers to the versions this one replaced, for the people who may export them.
	"""
	frappe.has_permission(RESPONSE, "read", throw=True)
	project = readable_project(survey_template)
	can_export = _can_export(project)
	earlier = earlier_versions(survey_template) if can_export else []
	results = survey_results(
		survey_template,
		survey_schema(survey_template),
		status=status,
		from_date=from_date,
		to_date=to_date,
		earlier={name: survey_schema(name) for name in earlier} if with_earlier else None,
	)
	return {
		**(results if can_export else without_small_groups(results, smallest_group(project))),
		"can_export": can_export,
		"earlier_versions": earlier,
		"can_share": can_share(project, frappe.session.user),
		"dashboard": project_dashboard(project),
	}


def _runs_an_empty_workspace(user: str) -> bool:
	"""The sidebar offers Results to whoever runs a workspace, also before its first project."""
	return not is_site_wide_reviewer(user) and not get_reachable_projects(user) and bool(get_managed_workspaces(user))


def readable_project(survey_template) -> str | None:
	"""The survey's project. A survey with none, or one that does not exist, is for site-wide reviewers only."""
	project = frappe.db.get_value(TEMPLATE, survey_template, "project")
	message = _("Not permitted to view these results")
	if project:
		permitted_projects(project, READ_PROJECT_ROLES, message)
	elif not is_site_wide_reviewer(frappe.session.user):
		frappe.throw(message, frappe.PermissionError)
	return project


def _can_export(project) -> bool:
	user = frappe.session.user
	allowed = is_site_wide_reviewer(user) or project in get_reachable_projects(user, EXPORT_PROJECT_ROLES)
	return allowed and bool(frappe.has_permission(RESPONSE, "export"))


def _response_counts(surveys) -> dict:
	if not surveys:
		return {}
	response = frappe.qb.DocType(RESPONSE)
	query = frappe.qb.from_(response).where(
		response.survey_template.isin(surveys) & (response.survey_status != "Draft")
	)
	return dict(
		query.select(response.survey_template, fn.Count(response.name))
		.groupby(response.survey_template)
		.run()
	)
