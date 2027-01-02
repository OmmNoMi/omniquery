import frappe
from frappe.model.document import Document

from omniquery.api.translations import carry_translations
from omniquery.permissions import REVIEWER_ROLE, get_managed_workspaces
from omniquery.services.renamed_choices import carry_renamed_translations, settle_renamed_choices
from omniquery.services.reworded_texts import note_reworded_texts, tell_form
from omniquery.services.schema_compiler import library_context


def _extract_workspace_sequence(workspace_name: str | None) -> str:
	if not workspace_name:
		return "001"
	clean = workspace_name.replace("OQW-", "").replace("WSP-", "").strip()
	digits = "".join(char for char in clean if char.isdigit())
	return digits if digits else "001"


def _extract_project_sequence(project_name: str | None, workspace_name: str | None = None) -> tuple[str, str]:
	workspace_seq = _extract_workspace_sequence(workspace_name)
	if not project_name:
		return workspace_seq, "001"
	clean = project_name.replace("OQP-", "").replace("PRO-", "").strip()
	parts = clean.split("-")
	if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
		return parts[0], parts[1]
	digits = "".join(char for char in clean if char.isdigit())
	return workspace_seq, (digits if digits else "001")


def _extract_survey_sequence(
	template_name: str | None, project_name: str | None = None, workspace_name: str | None = None
) -> tuple[str, str, str]:
	workspace_seq, project_seq = _extract_project_sequence(project_name, workspace_name)
	if not template_name:
		return workspace_seq, project_seq, "001"
	clean = template_name.replace("OQS-", "").replace("SVY-", "").strip()
	parts = clean.split("-")
	if len(parts) >= 3 and parts[0].isdigit() and parts[1].isdigit() and parts[2].isdigit():
		return parts[0], parts[1], parts[2]
	digits = "".join(char for char in clean if char.isdigit())
	return workspace_seq, project_seq, (digits if digits else "001")


def get_question_series(question_doc) -> str:
	if question_doc.scope == "Workspace":
		workspace_seq = _extract_workspace_sequence(question_doc.workspace)
		return f"OQQ-{workspace_seq}-.####"
	if question_doc.scope == "Project":
		workspace_seq, project_seq = _extract_project_sequence(question_doc.project, question_doc.workspace)
		return f"OQQ-{workspace_seq}-{project_seq}-.####"
	if question_doc.scope == "Survey":
		ws_seq, prj_seq, srv_seq = _extract_survey_sequence(
			question_doc.survey_template, question_doc.project, question_doc.workspace
		)
		return f"OQQ-{ws_seq}-{prj_seq}-{srv_seq}-.####"
	return "OQQ-.#####"


def fill_in_scope_parents(doc):
	"""A library question or choice list made for a survey or project belongs to that project's workspace."""
	if doc.scope == "Survey" and doc.survey_template and not doc.project:
		doc.project = frappe.db.get_value("OmniQuery Template", doc.survey_template, "project")
	if doc.scope in ("Project", "Survey") and doc.project and not doc.workspace:
		doc.workspace = frappe.db.get_value("OmniQuery Project", doc.project, "workspace")


class OmniQueryQuestion(Document):
	def autoname(self):
		if self.amended_from or (self.name and not self.name.startswith("format:")):
			return
		fill_in_scope_parents(self)
		self.name = frappe.model.naming.make_autoname(get_question_series(self))
		if not self.question_code:
			self.question_code = self.name
		else:
			self.question_code = self.question_code.strip()

	def before_validate(self):
		settle_renamed_choices([self])

	def before_insert(self):
		self._sync_version_number()
		if self.amended_from:
			self.status = "Draft"

	def before_save(self):
		self._sync_version_number()
		self._validate_scope_relations()
		self._validate_immutability()

	def after_insert(self):
		if self.amended_from:
			carry_translations({library_context(self.amended_from): library_context(self.name)})

	def on_update(self):
		carry_renamed_translations({self.question_code: library_context(self.name)}, self)
		note_reworded_texts(self)

	def onload(self):
		tell_form(self)

	def after_rename(self, old, new, merge=False):
		carry_translations({library_context(old): library_context(new)})

	def before_submit(self):
		self.status = "Active"

	def on_submit(self):
		"""Surveys keep the version they ask; new questions are offered this one."""
		if self.amended_from:
			frappe.db.set_value(self.doctype, {"name": self.amended_from, "status": "Active"}, "status", "Inactive")

	def on_cancel(self):
		self.status = "Inactive"

	def validate_amended_from(self):
		if not self.amended_from:
			return
		if not frappe.db.exists(self.doctype, self.amended_from):
			frappe.throw(frappe._("Amended question {0} does not exist").format(self.amended_from))

	def _sync_version_number(self):
		if not self.amended_from:
			self.question_version = 1
			return
		previous_version = frappe.db.get_value(self.doctype, self.amended_from, "question_version")
		self.question_version = (int(previous_version) + 1) if previous_version else 2

	def _validate_immutability(self):
		if self.docstatus == 1 and not self.flags.in_submit:
			frappe.throw(frappe._("A published question does not change. Use Edit as New Version."))

	def _validate_scope_relations(self):
		if self.scope == "Workspace" and not self.workspace:
			frappe.throw(frappe._("Choose the workspace that can use this question."))
		if self.scope == "Project" and not self.project:
			frappe.throw(frappe._("Choose the project that can use this question."))
		if self.scope == "Survey" and not self.survey_template:
			frappe.throw(frappe._("Choose the survey that can use this question."))



SCOPE_LEVELS = {
	"Platform": 4,
	"Workspace": 3,
	"Project": 2,
	"Survey": 1,
}


def get_user_effective_scope(user: str | None = None, workspace: str | None = None, project: str | None = None) -> str:
	"""
	Returns the highest administrative scope of the given user.
	Hierarchy: Platform (4) > Workspace (3) > Project (2) > Survey (1).
	"""
	user = user or frappe.session.user
	if not user or user == "Administrator":
		return "Platform"

	roles = set(frappe.get_roles(user))
	if roles & {"System Manager", "OmniQuery Admin"}:
		return "Platform"

	workspace = workspace or (project and frappe.db.get_value("OmniQuery Project", project, "workspace"))
	if REVIEWER_ROLE in roles or (workspace and workspace in get_managed_workspaces(user)):
		return "Workspace"

	if project:
		proj_roles = frappe.get_all(
			"OmniQuery Project Member",
			filters={"parent": project, "user": user},
			pluck="project_role",
		)
		if set(proj_roles) & {"Project Admin", "Project Manager"}:
			return "Project"

	return "Survey"


def branch_or_amend_question(
	source_question_name: str,
	target_scope: str = "Survey",
	survey_template: str | None = None,
	project: str | None = None,
	workspace: str | None = None,
	user: str | None = None,
):
	"""
	Bidirectional Scope Governance Engine:
	- Downward Authority: If user scope >= source question scope, amends (if docstatus==1) or updates in place (if docstatus==0).
	- Upward Protection: If user scope < source question scope, COPIES down to target_scope (v=1, amended_from=None).
	- Immutable Historical Survey Invariant: Never retrospectively mutates other templates.

	Server-side only: the caller checks the session user's permission on the survey first.
	"""
	source_doc = frappe.get_doc("OmniQuery Question", source_question_name)
	source_scope = source_doc.scope or "Platform"
	source_level = SCOPE_LEVELS.get(source_scope, 1)

	# Derive project and workspace from survey template if not explicitly provided
	if survey_template and not project:
		project = frappe.db.get_value("OmniQuery Template", survey_template, "project")
	if project and not workspace:
		workspace = frappe.db.get_value("OmniQuery Project", project, "workspace")

	user_scope = get_user_effective_scope(user, workspace=workspace, project=project)
	user_level = SCOPE_LEVELS.get(user_scope, 1)

	# Upward Protection: Lower user modifying higher scope question -> COPY down to target_scope
	if user_level < source_level or target_scope != source_scope:
		new_doc = frappe.copy_doc(source_doc)
		new_doc.name = None
		new_doc.amended_from = None
		new_doc.question_version = 1
		new_doc.docstatus = 0
		new_doc.status = "Draft"
		new_doc.scope = target_scope
		new_doc.survey_template = survey_template if target_scope == "Survey" else None
		new_doc.project = project if target_scope in ("Project", "Survey") else None
		new_doc.workspace = workspace if target_scope in ("Workspace", "Project", "Survey") else None
		if not new_doc.question_code or new_doc.question_code.startswith("OQQ-"):
			new_doc.question_code = None
		new_doc.insert(ignore_permissions=True)
		return new_doc

	# Same scope or downward authority:
	if source_doc.docstatus == 1:
		# Auto-amend active submitted question
		amended_doc = frappe.copy_doc(source_doc)
		amended_doc.name = None
		amended_doc.amended_from = source_doc.name
		amended_doc.question_version = (source_doc.question_version or 1) + 1
		amended_doc.docstatus = 0
		amended_doc.status = "Draft"
		amended_doc.scope = source_scope
		amended_doc.survey_template = survey_template or source_doc.survey_template
		amended_doc.project = project or source_doc.project
		amended_doc.workspace = workspace or source_doc.workspace
		amended_doc.insert(ignore_permissions=True)
		return amended_doc

	# Already in draft at authorized scope -> return existing
	return source_doc


@frappe.whitelist()
def set_in_use(question_name: str, in_use: bool):
	"""Offers a published question for new surveys, or no longer. Surveys that ask it keep it."""
	question = frappe.get_doc("OmniQuery Question", question_name)
	question.check_permission("submit")
	if question.docstatus != 1:
		frappe.throw(frappe._("Only a published question can be taken out of use or used again."))
	if in_use and frappe.db.exists(question.doctype, {"amended_from": question.name, "status": "Active"}):
		frappe.throw(frappe._("A newer version of this question is in use."))
	question.db_set("status", "Active" if in_use else "Inactive")


@frappe.whitelist()
def elevate_question(
	question_name: str, target_scope: str, target_workspace: str = None, target_project: str = None
):
	if not frappe.has_permission("OmniQuery Question", "create"):
		frappe.throw(frappe._("Not permitted to create Questions"), frappe.PermissionError)
	source_document = frappe.get_doc("OmniQuery Question", question_name)
	source_document.check_permission("read")
	elevated_document = frappe.copy_doc(source_document)
	_prepare_elevated_document(elevated_document, target_scope, target_workspace, target_project)
	elevated_document.insert()
	carry_translations({library_context(source_document.name): library_context(elevated_document.name)})
	return {"name": elevated_document.name, "scope": elevated_document.scope}


def _prepare_elevated_document(
	question_doc, target_scope: str, target_workspace: str | None, target_project: str | None
):
	question_doc.amended_from = None
	question_doc.question_version = 1
	question_doc.status = "Draft"
	question_doc.docstatus = 0
	question_doc.scope = target_scope
	question_doc.workspace = target_workspace if target_scope in ("Workspace", "Project") else None
	question_doc.project = target_project if target_scope == "Project" else None
	question_doc.survey_template = None
	if question_doc.question_code and question_doc.question_code.startswith("OQQ-"):
		question_doc.question_code = None

