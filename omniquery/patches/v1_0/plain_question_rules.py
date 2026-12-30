"""Limits and "ask only if" have plain fields beside their JSON. Each question already written, published ones
too, shows its rules there. What the app reads, the JSON and the compiled survey, is not touched."""

import frappe

from omniquery.services.question_rules import ask_if_fields, limit_fields

QUESTION_ROW = "OmniQuery Template Question Reference"


def execute():
	rows = frappe.get_all(QUESTION_ROW, fields=["name", "field_type", "conditional_logic_json", "validation_rules_json"])
	for row in rows:
		if row.conditional_logic_json or row.validation_rules_json:
			frappe.db.set_value(QUESTION_ROW, row.name, {**ask_if_fields(row), **limit_fields(row)}, update_modified=False)
