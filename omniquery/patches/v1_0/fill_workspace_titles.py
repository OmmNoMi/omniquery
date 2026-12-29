"""A workspace with no title showed as its OQW- id in every link to it. It now takes its name."""

import frappe


def execute():
	workspace = frappe.qb.DocType("OmniQuery Workspace")
	(
		frappe.qb.update(workspace)
		.set(workspace.workspace_title, workspace.workspace_name)
		.where(workspace.workspace_title.isnull() | (workspace.workspace_title == ""))
	).run()
