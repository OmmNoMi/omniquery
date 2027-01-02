import frappe
from frappe.model.document import Document
from frappe.utils import get_url, now_datetime

from omniquery.api.translations import carry_translations
from omniquery.omniquery.doctype.omniquery_supported_language.omniquery_supported_language import ensure_languages
from omniquery.services.answer_comparisons import validate_comparison_rules
from omniquery.services.cascading_options import validate_cascading_questions
from omniquery.services.question_rules import validate_question_rules
from omniquery.services.renamed_choices import carry_renamed_translations
from omniquery.services.response_title import DEFAULT_RESPONSE_TITLE_FORMAT
from omniquery.services.reworded_texts import note_reworded_texts, tell_form
from omniquery.services.schema_compiler import compile_template_schema, put_rows_in_display_order, survey_context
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
			self._keep_limit_and_lists_together()

	def before_insert(self):
		# no_copy covers Desk's Amend, but server-side frappe.copy_doc keeps no_copy fields
		if self.amended_from:
			self.status, self.published_at = "Draft", None
			self.version = (frappe.db.get_value(self.doctype, self.amended_from, "version") or 1) + 1

	def validate(self):
		# validate runs after submit has set docstatus 1, so only a draft can trip this
		if self.docstatus == 0 and self.status == "Published":
			frappe.throw(frappe._("A template with status 'Published' must have docstatus 1. Use Submit to publish."))

	def after_rename(self, old, new, merge=False):
		self._carry_translations(old)

	def _carry_translations(self, original):
		"""A new version, and a survey given another name, keep the translations of its wording."""
		contexts = {original: self.name}
		for row in self.questions:
			contexts[survey_context(original, row.question_code)] = survey_context(self.name, row.question_code)
		carry_translations(contexts)

	def before_save(self):
		if self.is_new() and self.amended_from:
			self._carry_translations(self.amended_from)
		carry_renamed_translations(
			{row.question_code: survey_context(self.name, row.question_code) for row in self.questions}, self, "questions"
		)
		self._validate_immutability()
		self._link_unlinked_questions()
		self._compile_schema()

	def on_update(self):
		note_reworded_texts(self)

	def onload(self):
		tell_form(self)

	def _keep_limit_and_lists_together(self):
		"""Unticking "Only Some of the Project Team" empties its lists. Lists that come from anywhere else tick it."""
		if self.limit_to_some or not (self.allowed_users or self.allowed_roles):
			return
		before = self.get_doc_before_save()
		if before and before.limit_to_some:
			self.allowed_users = self.allowed_roles = None
		else:
			self.limit_to_some = 1

	def _validate_someone_is_chosen(self):
		open_to_more = self.is_public or self.is_public_citizen_link
		if self.limit_to_some and not open_to_more and not (self.allowed_users or self.allowed_roles):
			frappe.throw(
				frappe._("Choose who can answer this survey, or untick {0}.").format(
					frappe.bold(frappe._(self.meta.get_label("limit_to_some")))
				),
				title=frappe._("Nobody is chosen"),
			)

	def before_submit(self):
		self._validate_someone_is_chosen()
		self.status = "Published"
		self.published_at = self.published_at or now_datetime()
		self._link_unlinked_questions()
		self._submit_linked_draft_questions()
		schema = self._compile_schema()
		# a draft may be saved half-built; what goes to the field must offer every dependent choice
		# and check every answer comparison
		validate_cascading_questions(schema["questions"])
		validate_comparison_rules(schema)
		validate_question_rules(schema)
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

	@property
	def survey_link(self):
		return get_url(f"/omniquery/{self.name}")

	@property
	def interviews_named_by(self):
		naming = [row.custom_label_override or row.label_en or row.question_code for row in self.questions if row.names_interview]
		written = (self.response_title_format or "").strip()
		if naming:
			return "\n".join(naming)
		if written and written != DEFAULT_RESPONSE_TITLE_FORMAT:
			return written
		return frappe._("The person's name, village and business when the survey asks for them, else the survey and the date.")

	def _name_interviews(self):
		"""The questions ticked as part of the name become the format; one written by hand stays while none is ticked."""
		naming = [f"{{{row.question_code}}}" for row in self.questions if row.names_interview and row.question_code]
		earlier = self.get_doc_before_save()
		if naming:
			self.response_title_format = " - ".join(naming)
		elif earlier and any(row.names_interview for row in earlier.questions):
			self.response_title_format = None

	def _compile_schema(self):
		# the schema asks sections and questions in the order Desk shows them (#169)
		put_rows_in_display_order(self, "sections")
		put_rows_in_display_order(self, "questions")
		self._name_interviews()
		return compile_template_schema(self)
