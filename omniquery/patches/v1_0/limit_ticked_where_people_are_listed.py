"""Who can answer was limited by filling two lists. It now starts with a tick box, on where a list is filled."""

import frappe


def execute():
	limited = frappe.get_all("OmniQuery Template", or_filters={"allowed_users": ["is", "set"], "allowed_roles": ["is", "set"]}, pluck="name")
	for survey in limited:
		frappe.db.set_value("OmniQuery Template", survey, "limit_to_some", 1, update_modified=False)
