import frappe
from frappe.model.document import Document

from omniquery.api.translations import carry_translations, carry_wording, refresh_surveys_using
from omniquery.omniquery.doctype.omniquery_question.omniquery_question import fill_in_scope_parents
from omniquery.services.schema_compiler import option_set_context, put_rows_in_display_order
from omniquery.services.survey_codes import fill_in_option_codes


class OmniQueryOptionSet(Document):
	def before_validate(self):
		fill_in_scope_parents(self)
		fill_in_option_codes(self)

	def after_rename(self, old, new, merge=False):
		carry_translations({option_set_context(old): option_set_context(new)})

	def on_update(self):
		"""An option that is called something else keeps its answer, so its translation and the surveys follow it."""
		earlier = self.get_doc_before_save()
		said = {row.option_code: row.label_text for row in earlier.options} if earlier else {}
		renamed = {
			said[row.option_code]: row.label_text
			for row in self.options
			if said.get(row.option_code) and row.label_text and said[row.option_code] != row.label_text
		}
		if renamed:
			carry_wording(option_set_context(self.name), renamed)
			refresh_surveys_using(self.doctype, self.name)

	def validate(self):
		self._validate_scope_constraints()
		self._validate_parent_options()
		# a question offers the choices in the order Desk shows them (#169)
		put_rows_in_display_order(self, "options")

	def _validate_scope_constraints(self):
		if self.scope == "Workspace" and not self.workspace:
			frappe.throw(frappe._("Choose the workspace that can use this choice list."))
		if self.scope == "Project" and not self.project:
			frappe.throw(frappe._("Choose the project that can use this choice list."))
		if self.scope == "Survey" and not self.survey_template:
			frappe.throw(frappe._("Choose the survey that can use this choice list."))

	def _validate_parent_options(self):
		# a set grouped by parent option (Block under District, #24) is read as a dict of parent ->
		# choices, so an option without a parent would never be offered
		with_parent = [bool(row.parent_option) for row in self.options or []]
		if any(with_parent) and not all(with_parent):
			frappe.throw(frappe._("Give every option a Parent Option, or none of them."))
