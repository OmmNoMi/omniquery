import frappe
from frappe.model.document import Document
from frappe.utils import now_datetime

from omniquery.omniquery.doctype.omniquery_supported_language.omniquery_supported_language import ensure_languages
from omniquery.services.answer_comparisons import validate_comparison_rules
from omniquery.services.cascading_options import validate_cascading_questions
from omniquery.services.schema_compiler import compile_template_schema, put_rows_in_display_order
from omniquery.services.survey_codes import fill_in_survey_codes


class OmniQueryTemplate(Document):
	def autoname(self):
		if self.amended_from or (self.name and not self.name.startswith("format:")):
			return
		workspace_sequence, project_sequence = "001", "001"
		if self.project and frappe.db.exists("OmniQuery Project", self.project):
			project_doc = frappe.get_doc("OmniQuery Project", self.project)
			workspace_name = project_doc.workspace or ""
			workspace_sequence = workspace_name.replace("OQW-", "").replace("WSP-", "") or "001"
			project_parts = project_doc.name.split("-")
			project_sequence = project_parts[-1] if len(project_parts) >= 2 and project_parts[-1].isdigit() else "001"
		self.name = frappe.model.naming.make_autoname(f"OQS-{workspace_sequence}-{project_sequence}-.###")

	def before_validate(self):
		ensure_languages(self)
		if self.docstatus == 0 or self.flags.in_submit:
			fill_in_survey_codes(self)

	def before_insert(self):
		# no_copy covers Desk's Amend, but server-side frappe.copy_doc keeps no_copy fields
		if self.amended_from:
			self.status, self.published_at = "Draft", None
			self.version = (frappe.db.get_value(self.doctype, self.amended_from, "version") or 1) + 1

	def validate(self):
		# validate runs after submit has set docstatus 1, so only a draft can trip this
		if self.docstatus == 0 and self.status == "Published":
			frappe.throw(frappe._("A template with status 'Published' must have docstatus 1. Use Submit to publish."))

	def before_save(self):
		self._validate_immutability()
		self._link_unlinked_questions()
		self._compile_schema()

	def before_submit(self):
		self.status = "Published"
		self.published_at = self.published_at or now_datetime()
		self._link_unlinked_questions()
		self._submit_linked_draft_questions()
		schema = self._compile_schema()
		# a draft may be saved half-built; what goes to the field must offer every dependent choice
		# and check every answer comparison
		validate_cascading_questions(schema["questions"])
		validate_comparison_rules(schema)
		self._replace_earlier_version()

	def _replace_earlier_version(self):
		"""Interviewers start new answers on this version; what is begun on the earlier one can still be sent."""
		if self.amended_from and self.replaces_earlier_version:
			frappe.db.set_value(self.doctype, {"name": self.amended_from, "status": "Published"}, "status", "Deprecated")

	def before_cancel(self):
		self.status = "Deprecated"

	def _link_unlinked_questions(self):
		"""Ensures all question rows are explicitly linked to master OmniQuery Question records."""
		workspace = frappe.db.get_value("OmniQuery Project", self.project, "workspace") if self.project else None
		for row in (self.questions or []):
			if not row.question and row.question_code:
				# the same code may be used in a workspace that has nothing to do with this survey
				shared = [
					question.name
					for question in frappe.get_all(
						"OmniQuery Question",
						{"question_code": row.question_code},
						["name", "scope", "workspace"],
						order_by="docstatus desc, question_version desc",
					)
					if question.scope == "Platform" or not question.workspace or question.workspace == workspace
				]
				if shared:
					row.question = shared[0]

	def _submit_linked_draft_questions(self):
		"""Submits any linked draft questions created for this survey template."""
		for row in (self.questions or []):
			if row.question:
				q_doc = frappe.get_doc("OmniQuery Question", row.question)
				if q_doc.docstatus == 0:
					q_doc.flags.ignore_permissions = True
					q_doc.submit()

	def validate_amended_from(self):
		"""Allow active survey versions to coexist without cancelling historical published versions."""
		if not self.amended_from:
			return
		if not frappe.db.exists(self.doctype, self.amended_from):
			frappe.throw(frappe._("Amended template {0} does not exist").format(self.amended_from))
		source_docstatus = frappe.db.get_value(self.doctype, self.amended_from, "docstatus")
		if source_docstatus == 0:
			frappe.throw(frappe._("Cannot amend draft template. Only submitted templates can be amended."))

	def _validate_immutability(self):
		if self.docstatus == 1 and not self.flags.in_submit:
			frappe.throw(frappe._("Cannot modify published template. Create a new version via Amend."))

	def _compile_schema(self):
		# the schema asks sections and questions in the order Desk shows them (#169)
		put_rows_in_display_order(self, "sections")
		put_rows_in_display_order(self, "questions")
		return compile_template_schema(self)
