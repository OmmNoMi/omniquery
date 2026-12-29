import frappe
from frappe import _
from frappe.model.document import Document
from frappe.model.workflow import apply_workflow
from frappe.utils import formatdate, now_datetime

from omniquery.permissions import template_workspace
from omniquery.services.cascading_options import invalid_dependent_answers, response_answers
from omniquery.services.idempotency import require_key
from omniquery.services.location import resolve_gps_status
from omniquery.services.phone import invalid_phone_answers
from omniquery.services.response_title import answers_from_items, resolve_response_title
from omniquery.workspace_access import can_review

# written only by sync (with db.set_value), so a form or API save may not change them
QUALITY_SIGNAL_FIELDS = ("time_spent_seconds", "gps_distance_variance_meters", "is_outlier_flagged", "outlier_reasons")
# the field app's own lifecycle: sync moves a response between these, reviewers move it on from Submitted
FIELD_STATES = ("Draft", "Submitted")
# a reviewer must say why, so these are reached only through apply_response_workflow
REASON_STATES = ("Audit Flagged", "Rejected")


class OmniQueryResponse(Document):
	def before_insert(self):
		# every way in (sync, Desk, Data Import, the API) files the response under its canonical key
		self.idempotency_key = require_key(self.idempotency_key)
		self.name = self.idempotency_key
		if not self.synced_at:
			self.synced_at = now_datetime()

	def before_submit(self):
		if not self.synced_at:
			self.synced_at = now_datetime()
		if not self.survey_status or self.survey_status == "Draft":
			self.survey_status = "Submitted"

	def validate_workflow(self):
		# sync inserts a response as Submitted, or submits a live draft, as the surveyor; the
		# workflow only governs review. Submitted cannot go back to Draft: docstatus 1 never returns to 0.
		before = self.get_doc_before_save()
		if self.survey_status in FIELD_STATES and (not before or before.survey_status in FIELD_STATES):
			return
		# the workflow's roles are site-wide; whose response it is decides here
		if self.has_value_changed("survey_status") and not can_review(self, frappe.session.user):
			frappe.throw(_("Not permitted to review responses of this project"), frappe.PermissionError)
		super().validate_workflow()

	def validate(self):
		# validate runs on insert, save and submit; before_save is skipped when a draft is submitted
		self.title = self.compute_title()
		self.gps_status = resolve_gps_status(self.gps_latitude, self.gps_longitude, self.gps_status)
		self._validate_submitted_answers()
		self._validate_respondent()
		if self.is_new():
			return
		self._guard_quality_signals()

	def _validate_respondent(self):
		if not self.respondent or not self.has_value_changed("respondent"):
			return
		if frappe.db.get_value("OmniQuery Respondent", self.respondent, "workspace") != template_workspace(self.survey_template):
			frappe.throw(_("Respondent {0} belongs to another workspace").format(self.respondent))

	def _validate_submitted_answers(self):
		"""Checks a submitted response's answers against its template. A draft may still be half-answered."""
		if self.docstatus == 0 and self.survey_status in (None, "", "Draft"):
			return
		schema = self.survey_template and frappe.db.get_value("OmniQuery Template", self.survey_template, "compiled_schema_json")
		if not schema:
			return
		questions = frappe.parse_json(schema).get("questions") or []
		answers = response_answers(self.items)
		# a Block must be one of the chosen District's blocks (#24)
		invalid = invalid_dependent_answers(questions, answers)
		if invalid:
			frappe.throw(_("These answers are not among the choices for the answer they depend on: {0}").format(", ".join(invalid)))
		# every way in (sync, Desk, Data Import, the API) gets the field app's phone rule (#22)
		invalid = invalid_phone_answers(questions, answers)
		if invalid:
			frappe.throw(_("These answers are not 10-digit mobile numbers: {0}").format(", ".join(invalid)))

	def compute_title(self):
		fmt, template_title = "", ""
		if self.survey_template:
			fmt, template_title = frappe.db.get_value(
				"OmniQuery Template", self.survey_template, ["response_title_format", "title"]
			) or ("", "")
		fallback = template_title or self.survey_template or _("Survey Response")
		captured = self.captured_at_local or self.creation
		if captured:
			fallback = f"{fallback}, {formatdate(captured)}"
		return resolve_response_title(answers_from_items(self.items), fmt or "", fallback_title=fallback)

	def before_update_after_submit(self):
		# every review step saves a submitted response, and validate never runs on those
		self._require_review_reason()

	def _guard_quality_signals(self):
		"""Without this a reviewer with write access could quietly clear a sync outlier flag."""
		changed = [field for field in QUALITY_SIGNAL_FIELDS if self.has_value_changed(field)]
		if changed:
			frappe.throw(_("Quality signals are recorded by sync and cannot be edited: {0}").format(", ".join(changed)))

	def _require_review_reason(self):
		# covers every path: the form, Desk's list workflow actions and the REST API all reach this save
		if self.survey_status in REASON_STATES and self.has_value_changed("survey_status"):
			if not frappe.flags.omniquery_review_reason:
				frappe.throw(_("A reason is required to move a response to {0}.").format(_(self.survey_status)))


@frappe.whitelist()
def apply_response_workflow(doc: str, action: str, reason: str | None = None):
	"""Frappe's apply_workflow with the reviewer's reason, which it records as a comment."""
	frappe.flags.omniquery_review_reason = (reason or "").strip()
	try:
		updated = apply_workflow(frappe.get_doc("OmniQuery Response", doc), action)
	finally:
		frappe.flags.omniquery_review_reason = None
	if (reason or "").strip():
		updated.add_comment("Comment", text=_("{0}: {1}").format(_(action), reason.strip()))
	return updated
