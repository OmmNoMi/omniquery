import hashlib
import json
import os

import frappe
from frappe import _
from frappe.core.utils import html_to_plain_text
from frappe.query_builder import Case
from frappe.query_builder import functions as fn
from frappe.utils import cstr
from frappe.utils.html_utils import sanitize_html

from omniquery.permissions import (
	COLLECT_PROJECT_ROLES,
	can_view_project,
	get_reachable_projects,
	has_template_permission,
	is_super_user,
	is_unassigned,
	template_workspace,
)

from omniquery.services.results import earlier_versions
from omniquery.services.schema_compiler import choice_wording, library_context, option_set_context, survey_context

from .limits import READS, hourly_limit

QUESTION_ROW = "OmniQuery Template Question Reference"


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
	"""Can the user read this template? user_can_fill_in says who may answer it. (#57)

	Public templates are open to everyone. Any other template needs project membership, through
	permissions.has_template_permission, and its allowed_users / allowed_roles then narrow that.
	Super users always pass.
	"""
	user = user or frappe.session.user
	if isinstance(template, str):
		template = _get_template_access_fields(template)
	if not template or not has_template_permission(template, "read", user):
		return False
	if is_super_user(user) or _is_public(template):
		return True
	return _in_allow_lists(template, user)


def user_can_fill_in(template, user=None):
	"""Can the user answer this survey: is it in their field app, and does sync accept their responses?

	Anyone may answer a public survey. Any other takes a project role that collects, or running the
	workspace; reading the results does not make someone an interviewer.
	"""
	user = user or frappe.session.user
	if isinstance(template, str):
		template = _get_template_access_fields(template)
	if not user_has_template_permission(template, user):
		return False
	if is_super_user(user) or _is_public(template):
		return True
	return template.project in get_reachable_projects(user, COLLECT_PROJECT_ROLES)


def _get_template_access_fields(template_name):
	fields = ["name", "project", "is_public", "is_public_citizen_link", "allowed_roles", "allowed_users"]
	return frappe.db.get_value("OmniQuery Template", resolve_template_name(template_name), fields, as_dict=True)


def _is_public(template):
	return bool(getattr(template, "is_public", 0) or getattr(template, "is_public_citizen_link", 0))


def _in_allow_lists(template, user):
	"""allowed_users / allowed_roles narrow a project's templates; with neither set, every member passes."""
	users = {u.strip().lower() for u in (getattr(template, "allowed_users", None) or "").split(",") if u.strip()}
	roles = {r.strip() for r in (getattr(template, "allowed_roles", None) or "").split(",") if r.strip()}
	if not users and not roles:
		return True
	return user.lower() in users or bool(roles & set(frappe.get_roles(user)))


def get_template_permission_query_conditions(user=None):
	"""Hook for Desk list view & Frappe ORM query filtering."""
	from omniquery.permissions import get_template_query_conditions
	return get_template_query_conditions(user=user)


def has_template_doc_permission(doc, ptype="read", user=None):
	"""Hook for Frappe has_permission check."""
	from omniquery.permissions import has_template_permission
	return has_template_permission(doc, ptype=ptype, user=user)


@frappe.whitelist(allow_guest=True)
@hourly_limit(READS)
def get_current_user_info():
	"""Returns authenticated session user profile and active roles for PWA authorization."""
	user = frappe.session.user
	roles = frappe.get_roles(user)
	return {
		"user": user,
		"is_guest": user == "Guest",
		"roles": roles,
		"full_name": frappe.utils.get_fullname(user) if user != "Guest" else _("Guest Surveyor"),
	}


# Set per project; the PWA hides each card until someone sets it (#14, #51).
PROJECT_HELP_FIELDS = ("support_email", "helpline_phone", "sop_sections")


def project_help(proj, w_meta=None) -> dict:
	"""The project's helpline and SOPs as the PWA shows them, with the SOP HTML sanitized. A helpline
	the project leaves empty is its workspace's.

	Frappe sanitizes a Text Editor on save, but db_set, data import and SQL skip that, and the PWA
	renders the SOPs as HTML.
	"""
	w_meta = w_meta or {}
	return {
		"support_email": proj.get("support_email") or w_meta.get("support_email") or "",
		"helpline_phone": proj.get("helpline_phone") or w_meta.get("helpline_phone") or "",
		"sop_sections": sanitize_html(proj.get("sop_sections") or "", always_sanitize=True),
	}


def project_description(proj) -> str:
	"""The project's description as plain text.

	It is a Text Editor field, so a Desk save stores it as HTML, but the PWA shows it as text and
	would print the tags (#18).
	"""
	return html_to_plain_text((proj or {}).get("description") or "")


def fetch_project_workspace_meta(project_ids):
	if not project_ids:
		return {}, {}
	projs = frappe.get_all(
		"OmniQuery Project",
		filters={"name": ["in", list(project_ids)]},
		fields=["name", "project_name", "status", "workspace", "grantor_organization", "description", *PROJECT_HELP_FIELDS],
	)
	p_map = {p.name: p for p in projs}
	return p_map, fetch_workspace_meta({p.workspace for p in projs})


def fetch_workspace_meta(ws_ids) -> dict:
	"""What the PWA needs of each workspace, by workspace id. Empty ids are skipped."""
	ws_ids = [ws for ws in ws_ids if ws]
	if not ws_ids:
		return {}
	workspaces = frappe.get_all(
		"OmniQuery Workspace",
		filters={"name": ["in", ws_ids]},
		fields=[
			"name",
			"workspace_name",
			"workspace_title",
			"support_email",
			"helpline_phone",
			"allow_recording",
			"max_audio_duration_mins",
		],
	)
	return {w.name: w for w in workspaces}


def workspace_title(w_meta) -> str:
	"""The workspace as the PWA names it: its title, else its name, never its raw id (#16)."""
	w_meta = w_meta or {}
	return w_meta.get("workspace_title") or w_meta.get("workspace_name") or ""


def recording_rules(w_meta) -> dict:
	"""The workspace's own recording rules. They travel inside the survey, so they follow the survey that is
	open, also offline, on a device that serves several workspaces. The PWA keeps the platform's rules on top."""
	if not w_meta:
		return {}
	return {"allowed": w_meta.allow_recording, "minutes": w_meta.max_audio_duration_mins}


def replaced_versions(tmpl) -> list[str]:
	"""The earlier versions no longer in use, the newest first. The app opens this survey for a link to one."""
	earlier = earlier_versions(tmpl.name) if tmpl.amended_from else []
	in_use = frappe.get_all("OmniQuery Template", {"name": ["in", earlier], "status": "Published"}, pluck="name") if earlier else []
	return [name for name in earlier if name not in in_use]


def enrich_template_meta(tmpl, p_map, w_map):
	p_meta = p_map.get(tmpl.project) or {}
	ws_id = p_meta.get("workspace") or ""
	w_meta = w_map.get(ws_id) or {}
	tmpl["replaces"] = replaced_versions(tmpl)
	tmpl["project_name"] = p_meta.get("project_name") or tmpl.project or ""
	tmpl["grantor_organization"] = p_meta.get("grantor_organization") or ""
	tmpl["project_description"] = project_description(p_meta)
	# the project's own status, so the project page header is right before its details load (#16)
	tmpl["project_status"] = p_meta.get("status") or ""
	tmpl["workspace"] = ws_id
	tmpl["workspace_title"] = workspace_title(w_meta)
	# cached with the template, so the helpline and SOPs still show offline (#14)
	tmpl.update(project_help(p_meta, w_meta))
	return tmpl


@frappe.whitelist(allow_guest=True)
@hourly_limit(READS)
def list_active_templates(project=None):
	"""Returns all published survey templates accessible to current user according to RBAC."""
	filters = {"status": "Published", "docstatus": 1}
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
			"amended_from",
			"target_category",
			"is_public",
			"is_public_citizen_link",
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
	return [enrich_template_meta(t, p_map, w_map) for t in templates if user_can_fill_in(t, current_user)]


@frappe.whitelist(allow_guest=True)
@hourly_limit(READS)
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

	workspace = template_workspace(template.name)
	schema = json.loads(template.compiled_schema_json) if template.compiled_schema_json else {}
	schema["recording"] = recording_rules(fetch_workspace_meta([workspace]).get(workspace))
	return {
		"template_name": template.name,
		"title": template.title,
		"project": template.project,
		"version": template.version,
		"status": template.status,
		"schema_hash_sha256": template.schema_hash_sha256,
		"schema": schema,
	}


@frappe.whitelist(allow_guest=True)
@hourly_limit(READS)
def get_translations(template_name=None, language_code="hi"):
	"""
	Returns the vernacular dictionary map using Frappe's native Translation DocType.
	Cascades: Context-specific (template / question code) -> Global Translation -> Returns dictionary.
	Zero raw SQL: Uses frappe.qb and frappe.get_all.
	"""
	if not language_code or language_code == "en":
		return {"survey_template": template_name, "language_code": language_code, "translations": {}}

	template_name = resolve_template_name(template_name)
	library_contexts, contexts = set(), []
	if template_name:
		_check_can_read_wording(template_name)
		contexts.append(template_name)
		rows = frappe.get_all(QUESTION_ROW, {"parent": template_name}, ["question", "question_code"])
		contexts += [survey_context(template_name, row.question_code) for row in rows if row.question_code]
		linked = [row.question for row in rows if row.question]
		option_sets = frappe.get_all("OmniQuery Question", {"name": ["in", linked or [""]], "options_set": ["is", "set"]}, pluck="options_set")
		library_contexts = {*map(library_context, linked), *map(option_set_context, option_sets)}
		contexts.extend(library_contexts)

	Translation = frappe.qb.DocType("Translation")
	query = (
		frappe.qb.from_(Translation)
		.select(Translation.source_text, Translation.translated_text, Translation.context)
		.where(Translation.language == language_code)
	)
	shared = Translation.context.isnull() | (Translation.context == "")
	query = query.where(Translation.context.isin(contexts) | shared if contexts else shared)

	rows = query.run(as_dict=True) or []
	shared_map = {r.source_text: r.translated_text for r in rows if not r.context}
	# the library's translations are shared by every survey that asks its questions
	shared_map.update({r.source_text: r.translated_text for r in rows if r.context in library_contexts})
	# two questions may both offer "Other", so a survey's own translation is found by its context too
	own_map = {(r.source_text, r.context): r.translated_text for r in rows if r.context and r.context not in library_contexts}
	dict_map = {**shared_map, **{source: text for (source, _context), text in own_map.items()}}

	# Load structured sections and questions metadata
	sections = []
	questions = []
	if template_name:
		sec_rows = frappe.get_all(
			"OmniQuery Section",
			filters={"parent": template_name},
			fields=["section_code as code", "section_title as title", "description"],
			order_by="display_order asc, idx asc"
		)
		sections = [
			{
				"code": s.code,
				"title": s.title,
				"translated_title": own_map.get((s.title, template_name)),
				"description": s.description,
				"translated_description": own_map.get((s.description, template_name)),
			}
			for s in sec_rows
		]

		q_rows = frappe.get_all(
			"OmniQuery Template Question Reference",
			filters={"parent": template_name},
			fields=["question", "question_code as code", "section_code", "label_en as label", "field_type", "options_json", "validation_rules_json"],
			order_by="display_order asc, idx asc"
		)
		# in the order they are asked: under their sections
		place = {s["code"]: index for index, s in enumerate(sections)}
		for q in sorted(q_rows, key=lambda row: place.get(row.section_code, len(place))):
			q_meta = {}
			if q.question:
				q_meta = frappe.db.get_value(
					"OmniQuery Question",
					q.question,
					["name", "scope", "question_version", "status", "docstatus", "amended_from", "options_set", "options_json", "label_en", "validation_rules_json"],
					as_dict=True
				) or {}

			opts = choice_wording(q.options_json or (not q_meta.get("options_set") and q_meta.get("options_json")), q_meta.get("options_set"))
			label = q.label or q_meta.get("label_en")
			unit = (frappe.parse_json(q.validation_rules_json or q_meta.get("validation_rules_json")) or {}).get("unit")
			questions.append({
				"code": q.code,
				"label": label,
				"translated_label": own_map.get((label, survey_context(template_name, q.code))) or own_map.get((label, template_name)),
				"field_type": q.field_type,
				"options": opts,
				"translated_options": [own_map.get((str(opt), survey_context(template_name, q.code))) for opt in opts],
				"unit": unit,
				"translated_unit": own_map.get((unit, survey_context(template_name, q.code))),
				"question": q.question,
				"scope": q_meta.get("scope") or "Platform",
				"question_version": q_meta.get("question_version") or 1,
				"status": q_meta.get("status") or "Draft",
				"docstatus": q_meta.get("docstatus", 0),
				"amended_from": q_meta.get("amended_from"),
			})

	texts = {text for s in sections for text in (s["title"], s["description"])}
	for q in questions:
		texts.update([q["label"], *map(str, q["options"]), q["unit"]])

	return {
		"template_name": template_name,
		"survey_template": template_name,
		"language_code": language_code,
		"translations": dict_map,
		# what a text shows while the survey has no translation of its own
		"shared_translations": {text: shared_map[text] for text in texts if text in shared_map},
		"sections": sections,
		"questions": questions,
	}



def _check_can_read_wording(template_name):
	"""Those who can fill in the survey, and those who can edit it."""
	if user_has_template_permission(template_name):
		return
	template = _get_template_access_fields(template_name)
	if not template or not has_template_permission(template, "write"):
		frappe.throw(
			_("You do not have permission to access survey template '{0}'").format(template_name),
			frappe.PermissionError,
		)


def _check_translation_contexts(translations, template):
	"""A translation belongs to the survey itself or to one of its questions."""
	allowed = {template.name, *(row.question_code for row in template.questions)}
	for item in translations:
		if (item.get("context") or template.name).strip() not in allowed:
			frappe.throw(_("This text is not part of the survey, so it cannot be translated here."))


@frappe.whitelist()
def save_template_field_translations(template_name, language_code, translations):
	"""
	Upserts field-level translations directly into Frappe's native Translation DocType.
	translations: list of dicts [{"source_text": "...", "translated_text": "...", "context": "..."}]
	An empty translated_text removes the survey's own translation.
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
	tmpl = frappe.get_doc("OmniQuery Template", template_name)
	tmpl.check_permission("write")
	_check_translation_contexts(translations, tmpl)

	for item in translations:
		# cstr: a choice may be a number, such as 1
		source_text = cstr(item.get("source_text")).strip()
		translated_text = cstr(item.get("translated_text")).strip()
		context = (item.get("context") or template_name).strip()
		if context != template_name:
			context = survey_context(template_name, context)

		existing = source_text and frappe.db.get_value(
			"Translation",
			{"language": language_code, "source_text": source_text, "context": context},
			"name",
		)
		if not source_text or not (translated_text or existing):
			continue

		if not translated_text:
			frappe.delete_doc("Translation", existing, ignore_permissions=True)
		elif existing:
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

	# Recompile template schema so cache is updated with new translations
	tmpl.reload()
	from omniquery.services.schema_compiler import compile_template_schema
	compile_template_schema(tmpl)
	# a published template is submitted (#28), and a translation changes what it shows, not what it
	# asks: refresh the compiled copy in place, and the new hash tells devices to fetch it again
	tmpl.db_set(
		{"compiled_schema_json": tmpl.compiled_schema_json, "schema_hash_sha256": tmpl.schema_hash_sha256}
	)
	frappe.db.commit()

	return {
		"status": "SUCCESS",
		"success": True,
		"saved_count": saved_count,
		"updated_count": saved_count,
	}



@frappe.whitelist(allow_guest=True)
@hourly_limit(READS)
def get_available_languages(template_name=None):
	"""
	Returns languages scoped to the specified template and its parent project.
	If template_name is given, cascades: Template languages -> Project languages -> Default ['en', 'hi'].
	If template_name is not provided, returns all enabled languages in Frappe master table.
	"""
	if template_name:
		template_name = resolve_template_name(template_name)
		if template_name and user_has_template_permission(template_name):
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
@hourly_limit(READS)
def get_service_worker():
	"""Serve the service worker for the whole site, with the names of this build's files filled in."""
	public = frappe.get_app_path("omniquery", "public")
	with open(os.path.join(public, "pwa", "sw.js"), encoding="utf-8") as f:
		content = f.read()

	built = os.path.join(public, "frontend", "assets")
	files = sorted(os.listdir(built)) if os.path.isdir(built) else []
	urls = json.dumps([f"/assets/omniquery/frontend/assets/{name}" for name in files])
	content = content.replace("const BUILT_FILES = [];", f"const BUILT_FILES = {urls};")
	version = hashlib.sha256(content.encode()).hexdigest()[:12]
	content = content.replace("omniquery-cache-dev", f"omniquery-cache-{version}")

	frappe.response["type"] = "download"
	frappe.response["display_content_as"] = "inline"
	frappe.response["filecontent"] = content.encode("utf-8")
	frappe.response["filename"] = "sw.js"
	frappe.response["content_type"] = "application/javascript; charset=utf-8"
	if not hasattr(frappe.local, "response_headers") or frappe.local.response_headers is None:
		frappe.local.response_headers = {}
	frappe.local.response_headers["Service-Worker-Allowed"] = "/"


@frappe.whitelist(allow_guest=True)
@hourly_limit(READS)
def get_bootstrap_data():
	"""Returns bootstrap user info and full authorized templates with compiled schema."""
	current_user = frappe.session.user
	user_info = get_current_user_info()
	templates = frappe.get_all(
		"OmniQuery Template",
		filters={"status": "Published", "docstatus": 1},
		fields=[
			"name",
			"title",
			"project",
			"version",
			"amended_from",
			"target_category",
			"is_public",
			"is_public_citizen_link",
			"allowed_roles",
			"allowed_users",
			"schema_hash_sha256",
			"published_at",
			"compiled_schema_json",
		],
		order_by="published_at desc",
	)
	authorized_raw = [t for t in templates if user_can_fill_in(t, current_user)]
	p_ids = {t.project for t in authorized_raw if t.project}
	p_map, w_map = fetch_project_workspace_meta(p_ids)

	authorized = []
	for t in authorized_raw:
		enriched = enrich_template_meta(t, p_map, w_map)
		schema_data = json.loads(t.compiled_schema_json) if t.compiled_schema_json else {}
		schema_data["recording"] = recording_rules(w_map.get(enriched.get("workspace")))
		authorized.append(
			{
				"name": t.name,
				"title": t.title,
				"project": t.project,
				"project_name": enriched.get("project_name") or t.project,
				"grantor_organization": enriched.get("grantor_organization") or "",
				"project_description": enriched.get("project_description") or "",
				"project_status": enriched.get("project_status") or "",
				"workspace": enriched.get("workspace") or "",
				"workspace_title": enriched.get("workspace_title") or "",
				**{field: enriched[field] for field in PROJECT_HELP_FIELDS},
				"version": t.version,
				"replaces": enriched["replaces"],
				"target_category": t.target_category,
				"schema_hash_sha256": t.schema_hash_sha256,
				"schema": schema_data,
			}
		)
	return {
		"user": (user_info.get("full_name") or user_info.get("user") or _("Guest Surveyor"))
		if isinstance(user_info, dict)
		else str(user_info),
		"templates": authorized,
		# no project and no site-wide role: the PWA tells them to ask their supervisor (#57)
		"is_unassigned": is_unassigned(current_user),
	}


@frappe.whitelist(allow_guest=True)
@hourly_limit(READS)
def get_surveyor_kpis(project=None):
	"""Today's, this week's, all-time and approved counts of the session user's own responses.

	daily_target is None when no target applies, so the dashboard shows no made-up goal (#55).
	"""
	counts = dict.fromkeys(("today_count", "week_count", "total_count", "approved_count"), 0)
	if frappe.session.user == "Guest":
		return {**counts, "daily_target": None}
	counts.update(_own_response_counts(frappe.session.user, project))
	return {**counts, "daily_target": _daily_target(frappe.session.user, project)}


def _daily_target(user: str, project=None) -> int | None:
	"""The member's own target, else their project's; across projects only when every one agrees (#55)."""
	rows = frappe.get_all(
		"OmniQuery Project Member", filters={"parenttype": "OmniQuery Project", "user": user}, fields=["parent", "daily_target"]
	)
	if project and project != "ALL":
		rows = [row for row in rows if row.parent == project]
	defaults = _project_targets({row.parent for row in rows})
	targets = {row.daily_target or defaults.get(row.parent) or None for row in rows}
	return targets.pop() if len(targets) == 1 else None


def _project_targets(projects: set[str]) -> dict:
	if not projects:
		return {}
	return dict(frappe.get_all("OmniQuery Project", filters={"name": ["in", list(projects)]}, fields=["name", "daily_target"], as_list=True))


def _own_response_counts(user: str, project=None) -> dict:
	response = frappe.qb.DocType("OmniQuery Response")
	query = frappe.qb.from_(response).where(response.survey_status != "Draft").where(_own_responses(response, user))
	if project and project != "ALL":
		query = query.where(response.project == project)
	today = frappe.utils.today()
	week = frappe.utils.add_days(today, -frappe.utils.getdate(today).weekday())
	row = query.select(*_kpi_columns(response, today, week)).run(as_dict=True)[0]
	return {key: int(value or 0) for key, value in row.items()}


def _own_responses(response, user: str):
	"""Rows the user owns or that sync credited to a Surveyor linked to them; no name guessing (#47)."""
	surveyors = frappe.get_all("OmniQuery Surveyor", filters={"user": user}, pluck="name")
	return (response.owner == user) | response.surveyor.isin(surveyors) if surveyors else response.owner == user


def _kpi_columns(response, today: str, week: str):
	def since(day, alias):
		return fn.Sum(Case().when(response.creation >= f"{day} 00:00:00", 1).else_(0)).as_(alias)

	approved = fn.Sum(Case().when(response.survey_status == "Approved", 1).else_(0)).as_("approved_count")
	return since(today, "today_count"), since(week, "week_count"), fn.Count(response.name).as_("total_count"), approved


@frappe.whitelist(allow_guest=True)
@hourly_limit(READS)
def get_project_details(project_id=None):
	"""
	The project's metadata with its helpline and field SOPs (project_help).

	Only for a project the caller may see (permissions.can_view_project); otherwise {} (#57).
	"""
	proj = _find_project(project_id)
	if not proj or not can_view_project(proj.name, frappe.session.user):
		return {}

	w_meta = fetch_workspace_meta([proj.workspace]).get(proj.workspace)
	proj.update(project_help(proj, w_meta))
	proj["description"] = project_description(proj)
	proj["workspace_title"] = workspace_title(w_meta)
	return {"project": proj}


PROJECT_DETAIL_FIELDS = [
	"name",
	"project_name",
	"status",
	"grantor_organization",
	"workspace",
	"description",
	"district_scope",
	"target_beneficiaries",
	"start_date",
	"end_date",
	*PROJECT_HELP_FIELDS,
]


def _find_project(project_id):
	"""The project by name, or by project_name as older PWA links pass it."""
	if not project_id:
		return None
	return frappe.db.get_value("OmniQuery Project", project_id, PROJECT_DETAIL_FIELDS, as_dict=True) or frappe.db.get_value(
		"OmniQuery Project", {"project_name": project_id}, PROJECT_DETAIL_FIELDS, as_dict=True
	)
