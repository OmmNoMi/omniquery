import frappe
from frappe.model.document import Document


class OmniQuerySupportedLanguage(Document):
	def validate(self):
		if self.language:
			lang_doc = frappe.db.get_value("Language", self.language, ["language_name"], as_dict=True)
			if lang_doc:
				self.language_name = lang_doc.language_name
			elif not frappe.db.exists("Language", self.language):
				# Auto-create custom/regional language in Frappe master (e.g. Marwari 'mwr', Bhojpuri 'bho', etc.)
				name_val = self.language_name or self.language.title()
				frappe.get_doc({
					"doctype": "Language",
					"language_code": self.language,
					"language_name": name_val,
				}).insert(ignore_permissions=True)
				self.language_name = name_val
