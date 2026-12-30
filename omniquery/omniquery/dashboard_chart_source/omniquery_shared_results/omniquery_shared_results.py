"""One question of a survey, or its interviews over time, as a chart on a project's dashboard."""

import frappe
from frappe import _

from omniquery.api.results import readable_project
from omniquery.services.shared_results import OVER_TIME, answer_rows, period_rows, shared_results


@frappe.whitelist()
def get(chart_name: str | None = None, filters: dict | str | None = None, **kwargs) -> dict | list:
	"""Anyone can send any filters, so the survey is checked every time and nothing is kept between users.

	Dates are not a filter: two periods a day apart would give away one person's answers.
	"""
	chosen = frappe.parse_json(filters or {})
	survey, show = chosen.get("survey"), chosen.get("show")
	frappe.has_permission("OmniQuery Response", "read", throw=True)
	readable_project(survey)
	if show == OVER_TIME:
		rows = period_rows(shared_results(survey)["over_time"])
		return _chart([row["label"] for row in rows], [row["count"] for row in rows], _("Interviews"))
	question = next(iter(shared_results(survey, [show])["questions"]), None)
	rows = answer_rows(question) if question else []
	shown = [row for row in rows if row["count"] is not None]
	labels, counts = [row["label"] for row in shown], [row["count"] for row in shown]
	if shown and len(shown) < len(rows):
		# a chart has little room for words; the client report and the Excel file name each hidden answer
		labels.append(_("{0} not shown").format(len(rows) - len(shown)))
		counts.append(0)
	return _chart(labels, counts, _("People"))


def _chart(labels, values, name) -> dict | list:
	return {"labels": labels, "datasets": [{"name": name, "values": values}]} if labels else []
