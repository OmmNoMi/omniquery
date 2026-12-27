import frappe
from frappe.model.document import Document


class OmniQuerySupportedLanguage(Document):
	def validate(self):
		ensure_language(self)


def ensure_languages(document):
	"""Every Supported Language row of a Project or Template has its Frappe Language record.

	Frappe runs no controller hook on a child row when its parent saves, so the parent calls this.
	"""
	for row in document.get("supported_languages") or []:
		ensure_language(row)


def ensure_language(row):
	"""Fills the row's language name, creating the Language record for a regional code (e.g. 'mwr', 'bho')."""
	if not row.language:
		return
	language_name = frappe.db.get_value("Language", row.language, "language_name")
	if language_name:
		row.language_name = language_name
		return
	row.language_name = row.language_name or row.language.title()
	frappe.get_doc({
		"doctype": "Language",
		"language_code": row.language,
		"language_name": row.language_name,
	}).insert(ignore_permissions=True)
