import frappe


def delete_test_docs(specs):
	"""Cancel and delete each (doctype, filters) match through delete_doc, so child rows go too.

	Errors are not swallowed: a record that cannot be removed should fail the test that
	made it, not surface later as an orphan row nobody can trace.

	A Surveyor is never forced: a person's record can be on answers the test did not make, and
	Frappe's link check then refuses instead of leaving those answers with a dead link (#163).
	"""
	for doctype, filters in specs:
		filters = _without_empty_matches(filters)
		if filters is None:
			continue
		for name in frappe.get_all(doctype, filters=filters, pluck="name"):
			doc = frappe.get_doc(doctype, name)
			if doc.docstatus == 1:
				doc.cancel()
			frappe.delete_doc(doctype, name, force=doctype != "OmniQuery Surveyor", ignore_permissions=True)


def _without_empty_matches(filters):
	"""Frappe reads "" in an "in" list as "or the field is empty": ["in", [""]], the usual stand-in for a
	list that found nothing, matches every row without a value. On 9 Dec 2026 one reached every Platform
	question on the shared site. Drop "" from an "in" list; when nothing is left, the spec matches nothing
	and returns None."""
	kept = {}
	for field, condition in filters.items():
		if isinstance(condition, list | tuple) and len(condition) == 2 and condition[0] == "in":
			values = condition[1] if isinstance(condition[1], list | tuple) else [condition[1]]
			values = [value for value in values if value not in ("", None)]
			if not values:
				return None
			condition = ["in", values]
		kept[field] = condition
	return kept


def sync_records_of(template):
	"""delete_test_docs specs for every Response filed under a test's own template, with the Sync Audit and
	Field Error Logs of those keys and of the template's rejected payloads. A key is a UUIDv4 (#25), so no
	key prefix can find a test's rows: give each test class its own template and clean up by it."""
	keys = set(frappe.get_all("OmniQuery Response", {"survey_template": template}, pluck="idempotency_key"))
	keys |= set(frappe.get_all("OmniQuery Sync Audit Log", {"raw_payload": ["like", f"%{template}%"]}, pluck="idempotency_key"))
	keys = list(keys) or [""]
	return [
		("OmniQuery Response", {"survey_template": template}),
		("OmniQuery Sync Audit Log", {"idempotency_key": ["in", keys]}),
		("OmniQuery Field Error Log", {"question_code": ["in", keys]}),
		("OmniQuery Field Error Log", {"survey_template": template}),
	]
