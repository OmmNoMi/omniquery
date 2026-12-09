import json

import frappe
from frappe import _


def resolve_template_name(template_name: str) -> str:
	if not template_name or frappe.db.exists("OmniQuery Template", template_name):
		return template_name or ""
	# Try matching by title directly
	by_title = frappe.db.get_value("OmniQuery Template", {"title": template_name}, "name")
	if by_title:
		return by_title
	clean = template_name[5:] if template_name.startswith("TMPL-") else template_name
	if "-" in clean and clean.rsplit("-", 1)[-1].isdigit():
		clean = clean.rsplit("-", 1)[0]
	by_clean = frappe.db.get_value("OmniQuery Template", {"title": clean}, "name")
	if by_clean:
		return by_clean
	# Try matching slugified title
	all_templates = frappe.get_all("OmniQuery Template", fields=["name", "title"])
	clean_slug = template_name.lower().replace("-", " ").replace("_", " ").strip()
	for t in all_templates:
		if t.title and t.title.lower().replace("-", " ").replace("_", " ").strip() == clean_slug:
			return t.name
	return template_name


def user_has_template_permission(template, user=None):
	"""
	Strict RBAC & Access Control for Survey Templates.
	Rules:
	1. Administrator and System Manager have unconditional access.
	2. If is_public is true (1), all users (including Guest) can access.
	3. If user is Guest and not public -> Denied.
	4. If allowed_users is specified, user must be in the comma-separated list.
	5. If allowed_roles is specified, user must possess at least one of the roles.
	6. If neither is specified, fallback to standard Frappe document permission check.
	"""
	if not user:
		user = frappe.session.user

	user_roles = set(frappe.get_roles(user))
	if "System Manager" in user_roles or "Administrator" in user_roles or user == "Administrator":
		return True

	if isinstance(template, str):
		template = resolve_template_name(template)
		template = frappe.db.get_value(
			"OmniQuery Template",
			template,
			["name", "is_public", "is_public_citizen_link", "allowed_roles", "allowed_users"],
			as_dict=True,
		)
		if not template:
			return False

	is_public = getattr(template, "is_public", 0) or getattr(template, "is_public_citizen_link", 0)
	if is_public:
		return True

	if user == "Guest":
		return False

	allowed_users_raw = getattr(template, "allowed_users", None) or ""
	if allowed_users_raw:
		allowed_users = [u.strip().lower() for u in allowed_users_raw.split(",") if u.strip()]
		if user.lower() in allowed_users:
			return True

	allowed_roles_raw = getattr(template, "allowed_roles", None) or ""
	if allowed_roles_raw:
		allowed_roles = [r.strip() for r in allowed_roles_raw.split(",") if r.strip()]
		if any(role in user_roles for role in allowed_roles):
			return True

	# If neither allowed_roles nor allowed_users are specified, check DocPerm
	if not allowed_roles_raw and not allowed_users_raw:
		tmpl_name = getattr(template, "name", None)
		if tmpl_name:
			return frappe.has_permission("OmniQuery Template", "read", doc=tmpl_name, user=user)
		return False

	return False


def get_template_permission_query_conditions(user=None):
	"""Hook for Desk list view & Frappe ORM query filtering."""
	from omniquery.permissions import get_template_query_conditions
	return get_template_query_conditions(user=user)


def has_template_doc_permission(doc, ptype="read", user=None):
	"""Hook for Frappe has_permission check."""
	from omniquery.permissions import has_template_permission
	return has_template_permission(doc, ptype=ptype, user=user)


@frappe.whitelist(allow_guest=True)
def get_current_user_info():
	"""Returns authenticated session user profile and active roles for PWA authorization."""
	user = frappe.session.user
	roles = frappe.get_roles(user)
	return {
		"user": user,
		"is_guest": user == "Guest",
		"roles": roles,
		"full_name": frappe.utils.get_fullname(user) if user != "Guest" else "Guest Surveyor",
	}


def fetch_project_workspace_meta(project_ids):
	if not project_ids:
		return {}, {}
	projs = frappe.get_all(
		"OmniQuery Project",
		filters={"name": ["in", list(project_ids)]},
		fields=["name", "project_name", "workspace", "grantor_organization", "description"],
	)
	p_map = {p.name: p for p in projs}
	ws_ids = {p.workspace for p in projs if p.workspace}
	workspaces = (
		frappe.get_all(
			"OmniQuery Workspace",
			filters={"name": ["in", list(ws_ids)]},
			fields=["name", "workspace_name", "workspace_title"],
		)
		if ws_ids
		else []
	)
	return p_map, {w.name: w for w in workspaces}


def enrich_template_meta(tmpl, p_map, w_map):
	p_meta = p_map.get(tmpl.project) or {}
	ws_id = p_meta.get("workspace") or ""
	w_meta = w_map.get(ws_id) or {}
	tmpl["project_name"] = p_meta.get("project_name") or tmpl.project or ""
	tmpl["grantor_organization"] = p_meta.get("grantor_organization") or ""
	tmpl["project_description"] = p_meta.get("description") or ""
	tmpl["workspace"] = ws_id
	tmpl["workspace_title"] = w_meta.get("workspace_title") or w_meta.get("workspace_name") or ws_id
	return tmpl


@frappe.whitelist(allow_guest=True)
def list_active_templates(project=None):
	"""Returns all published survey templates accessible to current user according to RBAC."""
	filters = {"status": "Published"}
	if project:
		filters["project"] = project

	templates = frappe.get_all(
		"OmniQuery Template",
		filters=filters,
		fields=[
			"name",
			"title",
			"project",
			"version",
			"target_category",
			"is_public",
			"allowed_roles",
			"allowed_users",
			"schema_hash_sha256",
			"published_at",
		],
		order_by="published_at desc",
	)

	p_ids = {t.project for t in templates if t.project}
	p_map, w_map = fetch_project_workspace_meta(p_ids)
	current_user = frappe.session.user
	return [enrich_template_meta(t, p_map, w_map) for t in templates if user_has_template_permission(t, current_user)]


@frappe.whitelist(allow_guest=True)
def get_schema(template_name, version=None):
	"""Fetches compiled JSON schema after verifying user permission."""
	if not template_name:
		frappe.throw(_("Template name is mandatory"), frappe.ValidationError)

	current_user = frappe.session.user
	template_name = resolve_template_name(template_name)
	if not user_has_template_permission(template_name, current_user):
		frappe.throw(
			_("You do not have permission to access survey template '{0}'").format(template_name),
			frappe.PermissionError,
		)

	template = frappe.get_doc("OmniQuery Template", template_name)

	if not template.compiled_schema_json:
		template.save(ignore_permissions=True)

	return {
		"template_name": template.name,
		"title": template.title,
		"project": template.project,
		"version": template.version,
		"status": template.status,
		"schema_hash_sha256": template.schema_hash_sha256,
		"schema": json.loads(template.compiled_schema_json) if template.compiled_schema_json else {},
	}


@frappe.whitelist(allow_guest=True)
def get_translations(template_name=None, language_code="hi"):
	"""
	Returns the vernacular dictionary map using Frappe's native Translation DocType.
	Cascades: Context-specific (template / question code) -> Global Translation -> Returns dictionary.
	Zero raw SQL: Uses frappe.qb and frappe.get_all.
	"""
	if not language_code or language_code == "en":
		return {"survey_template": template_name, "language_code": language_code, "translations": {}}

	template_name = resolve_template_name(template_name)
	contexts = []
	if template_name:
		contexts.append(template_name)
		q_codes = frappe.get_all(
			"OmniQuery Template Question Reference",
			filters={"parent": template_name},
			pluck="question_code"
		)
		contexts.extend([q for q in q_codes if q])

	Translation = frappe.qb.DocType("Translation")
	query = (
		frappe.qb.from_(Translation)
		.select(Translation.source_text, Translation.translated_text, Translation.context)
		.where(Translation.language == language_code)
	)
	if contexts:
		query = query.where((Translation.context.isin(contexts)) | (Translation.context.isnull()) | (Translation.context == ""))

	rows = query.run(as_dict=True) or []
	dict_map = {}
	# Global first
	for r in rows:
		if not r.context:
			dict_map[r.source_text] = r.translated_text
	# Specific context overrides
	for r in rows:
		if r.context:
			dict_map[r.source_text] = r.translated_text

	# Load structured sections and questions metadata
	sections = []
	questions = []
	if template_name:
		sec_rows = frappe.get_all(
			"OmniQuery Section",
			filters={"parent": template_name},
			fields=["section_code as code", "section_title as title"],
			order_by="display_order asc, idx asc"
		)
		sections = [{"code": s.code, "title": s.title} for s in sec_rows]

		q_rows = frappe.get_all(
			"OmniQuery Template Question Reference",
			filters={"parent": template_name},
			fields=["question", "question_code as code", "label_en as label", "field_type", "options_json"],
			order_by="display_order asc, idx asc"
		)
		for q in q_rows:
			opts = []
			if q.options_json:
				try:
					opts = json.loads(q.options_json) if isinstance(q.options_json, str) else q.options_json
				except Exception:
					opts = []

			q_meta = {}
			if q.question:
				q_meta = frappe.db.get_value(
					"OmniQuery Question",
					q.question,
					["name", "scope", "question_version", "status", "docstatus", "amended_from"],
					as_dict=True
				) or {}

			questions.append({
				"code": q.code,
				"label": q.label,
				"field_type": q.field_type,
				"options": opts if isinstance(opts, list) else [],
				"question": q.question,
				"scope": q_meta.get("scope") or "Platform",
				"question_version": q_meta.get("question_version") or 1,
				"status": q_meta.get("status") or "Draft",
				"docstatus": q_meta.get("docstatus", 0),
				"amended_from": q_meta.get("amended_from"),
			})

	return {
		"template_name": template_name,
		"survey_template": template_name,
		"language_code": language_code,
		"translations": dict_map,
		"sections": sections,
		"questions": questions,
	}



@frappe.whitelist()
def save_template_field_translations(template_name, language_code, translations):
	"""
	Upserts field-level translations directly into Frappe's native Translation DocType.
	translations: list of dicts [{"source_text": "...", "translated_text": "...", "context": "..."}]
	"""
	if not frappe.has_permission("OmniQuery Template", "write"):
		frappe.throw(_("Not permitted to manage translations"), frappe.PermissionError)

	template_name = resolve_template_name(template_name)
	if not template_name or not language_code or not translations:
		frappe.throw(_("Missing template, language, or translations payload"))

	if language_code == "en":
		frappe.throw(_(
			"English ('en') is the immutable source language of survey questions and options. "
			"Base English definitions can only be altered by Survey Administrators via template versioning, "
			"as altering base units (e.g. Monthly vs Yearly) would invalidate historical response data."
		))

	if isinstance(translations, str):
		translations = json.loads(translations)

	saved_count = 0
	# Track question rows in this template that may need branching/amending
	tmpl = frappe.get_doc("OmniQuery Template", template_name)
	question_rows_by_code = {q.question_code: q for q in (tmpl.questions or []) if q.question_code}
	questions_modified = set()

	from omniquery.omniquery.doctype.omniquery_question.omniquery_question import branch_or_amend_question

	for item in translations:
		source_text = (item.get("source_text") or "").strip()
		translated_text = (item.get("translated_text") or "").strip()
		context = (item.get("context") or template_name).strip()

		if not source_text or not translated_text:
			continue

		# If context is a question_code present in this template, branch or amend if needed
		if context in question_rows_by_code and context not in questions_modified:
			q_row = question_rows_by_code[context]
			# Ensure master link exists
			master_q = q_row.question
			if not master_q:
				master_q = frappe.db.get_value(
					"OmniQuery Question",
					{"question_code": context},
					"name",
					order_by="docstatus desc, question_version desc"
				)
			if master_q:
				# Apply Scope Governance: Copy down or Amend
				branched_q = branch_or_amend_question(
					source_question_name=master_q,
					target_scope="Survey",
					survey_template=template_name,
					project=tmpl.project,
					user=frappe.session.user,
				)
				if branched_q and branched_q.name != q_row.question:
					q_row.question = branched_q.name
					# If branched question generated a new question_code, keep mapping
					frappe.db.set_value("OmniQuery Template Question Reference", q_row.name, "question", branched_q.name)
				questions_modified.add(context)

		existing = frappe.db.get_value(
			"Translation",
			{"language": language_code, "source_text": source_text, "context": context},
			"name",
		)
		if existing:
			doc = frappe.get_doc("Translation", existing)
			doc.translated_text = translated_text
			doc.save(ignore_permissions=True)
		else:
			doc = frappe.get_doc({
				"doctype": "Translation",
				"language": language_code,
				"source_text": source_text,
				"context": context,
				"translated_text": translated_text,
			})
			doc.insert(ignore_permissions=True)
		saved_count += 1

	frappe.db.commit()
	frappe.cache.hdel("user_translations", language_code)

	# Recompile template schema so cache is updated with new translations and updated question links
	tmpl.reload()
	from omniquery.services.schema_compiler import compile_template_schema
	compile_template_schema(tmpl)
	tmpl.save(ignore_permissions=True)
	frappe.db.commit()

	return {
		"status": "SUCCESS",
		"success": True,
		"saved_count": saved_count,
		"updated_count": saved_count,
		"branched_questions": list(questions_modified),
	}



@frappe.whitelist(allow_guest=True)
def get_available_languages(template_name=None):
	"""
	Returns languages scoped to the specified template and its parent project.
	If template_name is given, cascades: Template languages -> Project languages -> Default ['en', 'hi'].
	If template_name is not provided, returns all enabled languages in Frappe master table.
	"""
	if template_name:
		template_name = resolve_template_name(template_name)
		if template_name and frappe.db.exists("OmniQuery Template", template_name):
			tmpl = frappe.get_doc("OmniQuery Template", template_name)
			from omniquery.services.schema_compiler import get_effective_template_languages
			eff_langs, _ = get_effective_template_languages(tmpl)
			return [
				{
					"name": l["code"],
					"code": l["code"],
					"language_name": l["label"],
					"label": l["label"],
					"is_default": l.get("is_default", False),
				}
				for l in eff_langs
			]

	langs = frappe.get_all(
		"Language",
		filters={"enabled": 1},
		fields=["name", "language_name"],
		order_by="language_name asc",
	)
	result = []
	for l in langs:
		result.append({
			"name": l.name,
			"code": l.name,
			"language_name": l.language_name or l.name,
			"label": l.language_name or l.name,
		})
	if not result:
		return [
			{"name": "en", "code": "en", "language_name": "English", "label": "English"},
			{"name": "hi", "code": "hi", "language_name": "हिन्दी (Hindi)", "label": "हिन्दी (Hindi)"},
		]
	return result


@frappe.whitelist(allow_guest=True)
def get_service_worker():
	"""Serves the Service Worker script with Service-Worker-Allowed root scope header and dynamic cache hash."""
	import os

	sw_path = os.path.join(frappe.get_app_path("omniquery"), "public", "pwa", "sw.js")
	try:
		with open(sw_path, encoding="utf-8") as f:
			content = f.read()

		# Inject dynamic cache version based on dist bundle mtime
		bundle_path = os.path.join(frappe.get_app_path("omniquery"), "public", "dist", "omniquery.bundle.js")
		v_hash = str(int(os.path.getmtime(bundle_path))) if os.path.exists(bundle_path) else "20261005_v33"
		content = content.replace("omniquery-cache-v32", f"omniquery-cache-v{v_hash}")
	except Exception:
		content = "// OmniQuery Service Worker"

	frappe.response["type"] = "download"
	frappe.response["display_content_as"] = "inline"
	frappe.response["filecontent"] = content.encode("utf-8")
	frappe.response["filename"] = "sw.js"
	frappe.response["content_type"] = "application/javascript; charset=utf-8"
	if not hasattr(frappe.local, "response_headers") or frappe.local.response_headers is None:
		frappe.local.response_headers = {}
	frappe.local.response_headers["Service-Worker-Allowed"] = "/"


@frappe.whitelist(allow_guest=True)
def get_bootstrap_data():
	"""Returns bootstrap user info and full authorized templates with compiled schema."""
	current_user = frappe.session.user
	user_info = get_current_user_info()
	templates = frappe.get_all(
		"OmniQuery Template",
		filters={"status": "Published"},
		fields=[
			"name",
			"title",
			"project",
			"version",
			"target_category",
			"is_public",
			"allowed_roles",
			"allowed_users",
			"schema_hash_sha256",
			"published_at",
			"compiled_schema_json",
		],
		order_by="published_at desc",
	)
	authorized_raw = [t for t in templates if user_has_template_permission(t, current_user)]
	p_ids = {t.project for t in authorized_raw if t.project}
	p_map, w_map = fetch_project_workspace_meta(p_ids)

	authorized = []
	for t in authorized_raw:
		enriched = enrich_template_meta(t, p_map, w_map)
		schema_data = json.loads(t.compiled_schema_json) if t.compiled_schema_json else {}
		authorized.append(
			{
				"name": t.name,
				"title": t.title,
				"project": t.project,
				"project_name": enriched.get("project_name") or t.project,
				"grantor_organization": enriched.get("grantor_organization") or "",
				"project_description": enriched.get("project_description") or "",
				"workspace": enriched.get("workspace") or "",
				"workspace_title": enriched.get("workspace_title") or "",
				"version": t.version,
				"target_category": t.target_category,
				"schema_hash_sha256": t.schema_hash_sha256,
				"schema": schema_data,
			}
		)
	return {
		"user": (user_info.get("full_name") or user_info.get("user") or "Guest Surveyor")
		if isinstance(user_info, dict)
		else str(user_info),
		"templates": authorized,
	}


@frappe.whitelist(allow_guest=True)
def email_surveyor_backup(recipient_email=None, surveyor_name=None, note=None, data_json=None, data_csv=None):
	"""
	Emergency email backup endpoint: sends survey data dump (JSON/CSV) to admin email.
	"""
	if not recipient_email:
		recipient_email = (
			frappe.db.get_single_value("System Settings", "email_notification_recipient")
			or "admin@ommnomi.local"
		)

	surveyor = surveyor_name or frappe.session.user or "Field Surveyor"
	now_str = frappe.utils.now_datetime().strftime("%Y-%m-%d %H:%M:%S")

	subject = f"[OmniQuery Emergency Data Backup] from {surveyor} ({now_str})"

	body = f"""
	<h3>OmniQuery Field Device Data Backup</h3>
	<p><strong>Sent by:</strong> {frappe.utils.escape_html(str(surveyor))}</p>
	<p><strong>Timestamp:</strong> {now_str}</p>
	<p><strong>Notes / Error Report:</strong> {frappe.utils.escape_html(str(note or "Direct Emergency Backup Export from PWA"))}</p>
	<hr>
	<p>Attached are the raw JSON database dump and tabular CSV responses from the surveyor's offline device storage.</p>
	"""

	attachments = []
	today_date = frappe.utils.today()
	if data_json:
		attachments.append(
			{
				"fname": f"OmniQuery_Backup_{today_date}.json",
				"fcontent": data_json.encode("utf-8")
				if isinstance(data_json, str)
				else str(data_json).encode("utf-8"),
			}
		)
	if data_csv:
		attachments.append(
			{
				"fname": f"OmniQuery_Responses_{today_date}.csv",
				"fcontent": data_csv.encode("utf-8")
				if isinstance(data_csv, str)
				else str(data_csv).encode("utf-8"),
			}
		)

	try:
		frappe.sendmail(
			recipients=[recipient_email],
			subject=subject,
			message=body,
			attachments=attachments,
			delayed=False,
		)
		return {"status": "SUCCESS", "message": f"Backup email successfully dispatched to {recipient_email}"}
	except Exception as e:
		frappe.log_error("OmniQuery Emergency Backup Email Error", str(e))
		return {"status": "ERROR", "error": str(e), "message": "Server mail dispatch error"}


@frappe.whitelist(allow_guest=True)
def get_surveyor_kpis(project=None):
	"""
	Returns daily and aggregate KPI statistics for the current surveyor, optionally filtered by project.
	"""
	user = frappe.session.user
	today_start = frappe.utils.today() + " 00:00:00"
	week_start = frappe.utils.add_days(frappe.utils.today(), -frappe.utils.get_datetime().weekday()) + " 00:00:00"

	today_count = 0
	week_count = 0
	total_count = 0

	if user != "Guest":
		try:
			Response = frappe.qb.DocType("OmniQuery Response")

			def build_query(since=None):
				query = (
					frappe.qb.from_(Response)
					.select(frappe.qb.fn.Count("*"))
					.where(Response.survey_status != "Draft")
					.where((Response.owner == user) | (Response.surveyor.like(f"%{user}%")))
				)
				if since:
					query = query.where(Response.creation >= since)
				if project and project != "ALL":
					Template = frappe.qb.DocType("OmniQuery Template")
					tmpl_subquery = (
						frappe.qb.from_(Template)
						.select(Template.name)
						.where((Template.project == project) | (Template.name == project))
					)
					query = query.where(Response.survey_template.isin(tmpl_subquery))
				return query

			today_res = build_query(since=today_start).run()
			today_count = (today_res and today_res[0][0]) or 0

			week_res = build_query(since=week_start).run()
			week_count = (week_res and week_res[0][0]) or 0

			total_res = build_query().run()
			total_count = (total_res and total_res[0][0]) or 0

			# Query supervisor approval count
			appr_query = build_query().where(Response.survey_status == "Approved")
			appr_res = appr_query.run()
			approved_count = (appr_res and appr_res[0][0]) or 0
		except Exception:
			approved_count = 0

	return {
		"today_count": today_count,
		"week_count": week_count,
		"total_count": total_count,
		"approved_count": approved_count,
		"daily_target": 10,
	}


@frappe.whitelist(allow_guest=True)
def get_project_details(project_id=None):
	"""
	Returns comprehensive project metadata, guidelines, SOPs, and training materials.
	"""
	if not project_id:
		tmpl = frappe.db.get_value("OmniQuery Template", {"status": "Published"}, "project")
		project_id = tmpl or "OQP-001-001"

	proj = frappe.db.get_value(
		"OmniQuery Project",
		project_id,
		[
			"name",
			"project_name",
			"grantor_organization",
			"workspace",
			"description",
			"district_scope",
			"target_beneficiaries",
			"start_date",
			"end_date",
		],
		as_dict=True,
	)
	if not proj:
		proj = frappe.db.get_value(
			"OmniQuery Project",
			{"project_name": project_id},
			[
				"name",
				"project_name",
				"grantor_organization",
				"workspace",
				"description",
				"district_scope",
				"target_beneficiaries",
				"start_date",
				"end_date",
			],
			as_dict=True,
		)
		if not proj:
			proj = {
				"name": project_id,
				"project_name": project_id,
				"grantor_organization": "State Rural Livelihoods Mission / SVEP",
				"description": "Field Survey & Beneficiary Enterprise Assessment",
			}

	# Training modules & field SOPs for surveyors
	training_modules = [
		{
			"id": "sop-01",
			"title": "Field Survey Protocol & Ethical Guidelines",
			"category": "Field SOP",
			"icon": "📜",
			"summary": "Mandatory protocols for introducing the study, voluntary participation, and respondent respect.",
			"points": [
				"Always introduce yourself with authorized surveyor credentials and clearly explain the non-commercial research objectives.",
				"Obtain explicit voluntary oral or written consent before initiating questioning.",
				"Ensure privacy during interview sessions. Do not discuss personal financial details in public earshot.",
				"Capture GPS coordinates accurately while physically standing at the enterprise location.",
			],
		},
		{
			"id": "training-02",
			"title": "Turnover & Financial Estimation Guide",
			"category": "Data Accuracy",
			"icon": "💰",
			"summary": "How to assist respondents with multi-year turnover and enterprise cost estimates.",
			"points": [
				"If accounts are not maintained on paper, compute annual turnover by averaging typical monthly cash inflows multiplied by operational months.",
				"For table questions (e.g. Q4 challenges & Q9 turnover distributions), cross-verify percentages with the respondent.",
				"Record loans and capital sources from SHGs, village organizations, banks, or informal lenders separately.",
				"Ensure zero or non-applicable values are clearly marked rather than skipping items.",
			],
		},
		{
			"id": "tech-03",
			"title": "Offline Data Collection & Recovery Guide",
			"category": "App & Recovery",
			"icon": "⚡",
			"summary": "Zero-data-loss workflows for remote field operations without cellular internet.",
			"points": [
				"OmniQuery runs 100% offline. Responses, draft progress, and GPS are saved immediately in device storage (IndexedDB).",
				"Monitor the ⚡ badge in the header: it indicates how many completed responses are stored in the queue awaiting sync.",
				"When returning to network coverage or village Wi-Fi, tap 'Sync Now' to push records to the server.",
				"Use 'Filled Forms' to inspect completed submissions, review answers, and export emergency backups to JSON/CSV.",
			],
		},
	]

	# Support Helpline
	helpline = {
		"supervisor_name": "Field Operations Lead",
		"email": "fieldsupport@ommnomi.in",
		"phone": "+91 1800-102-OMNI",
		"hours": "8:00 AM – 7:00 PM IST (Mon–Sat)",
	}

	return {
		"project": proj,
		"training_modules": training_modules,
		"helpline": helpline,
	}


