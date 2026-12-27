import frappe


def get_context(context):
	if isinstance(context, dict):
		ctx = frappe._dict(context)
	else:
		ctx = context

	ctx.no_cache = 1
	app_path = (frappe.form_dict.get("app_path") or "").strip("/")
	ctx.initial_survey_id = ""
	ctx.initial_project_id = ""

	ctx.title = "OmniQuery · OmmNoMi Field Survey Platform"

	if app_path.startswith("project/"):
		ctx.initial_project_id = app_path.split("project/", 1)[1].strip("/")
		if ctx.initial_project_id:
			proj_name = (
				frappe.db.get_value("OmniQuery Project", ctx.initial_project_id, "project_name")
				or ctx.initial_project_id
			)
			ctx.title = f"{proj_name} · OmniQuery"
	elif app_path:
		from omniquery.api.survey import resolve_template_name
		resolved_id = resolve_template_name(app_path)
		ctx.initial_survey_id = resolved_id or app_path
		if frappe.db.exists("OmniQuery Template", ctx.initial_survey_id):
			t_title = frappe.db.get_value("OmniQuery Template", ctx.initial_survey_id, "title")
			if t_title:
				ctx.title = f"{t_title} · OmniQuery"


	# as hrms and builder do: a GET is not committed, so persist a newly generated token for frappe-ui's POSTs
	csrf_token = frappe.sessions.get_csrf_token()
	frappe.db.commit()  # nosemgrep
	ctx.csrf_token = csrf_token

	user_lang = getattr(frappe.local, "lang", None) or "en"
	try:
		from frappe.translate import get_all_translations
		translations = get_all_translations(user_lang)
	except Exception:
		translations = {}
	ctx.translations = translations
	ctx.lang = user_lang

	# get_singles_dict, not get_single_value, which throws on a site that has not migrated the field yet
	settings = frappe.db.get_singles_dict("OmniQuery Settings", cast=True)
	ctx.scroll_changes_numbers = bool(settings.get("scroll_changes_numbers"))

	ctx.current_user = frappe.session.user
	ctx.user_roles = frappe.get_roles(ctx.current_user)
	# the PWA greets the surveyor by name (#51). Every value above and below goes into the page's
	# script through |tojson, so the template, not this code, encodes it
	ctx.current_user_fullname = frappe.utils.get_fullname(ctx.current_user) if ctx.current_user != "Guest" else ""
	try:
		import os
		bundle_path = os.path.join(frappe.get_app_path("omniquery"), "public", "dist", "omniquery.bundle.js")
		ctx.bundle_version = str(int(os.path.getmtime(bundle_path))) if os.path.exists(bundle_path) else "20261005_v33"
	except Exception:
		ctx.bundle_version = "20261005_v33"
	return ctx

