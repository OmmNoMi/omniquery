from pathlib import Path

import frappe
from frappe.translate import get_translations_from_apps


def app_languages():
	"""English and every language with a file in omniquery/locale, as the settings dialog offers them."""
	codes = ["en", *sorted(po.stem.replace("_", "-") for po in Path(frappe.get_app_path("omniquery", "locale")).glob("*.po"))]
	names = dict(frappe.get_all("Language", {"name": ["in", codes]}, ["name", "language_name"], as_list=True))
	return [{"code": code, "label": names.get(code) or code} for code in codes]


def page_messages(lang, apps):
	"""The apps' translations into `lang`, then the site's own Translation records over them. Only
	records without a context: one with a context applies in one place, not everywhere the text shows."""
	if lang == "en":
		return {}
	own = frappe.get_all(
		"Translation",
		{"language": lang, "context": ["is", "not set"]},
		["source_text", "translated_text"],
		as_list=True,
	)
	return {**get_translations_from_apps(lang, apps), **dict(own)}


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
	ctx.lang = user_lang
	ctx.translations = page_messages(user_lang, ("frappe", "omniquery"))
	# the app's language is chosen on the device, apart from the account's and the survey's, so the page
	# brings the messages of every language the app is translated into, and they are there offline
	ctx.app_languages = app_languages()
	ctx.app_messages = {
		language["code"]: page_messages(language["code"], ("omniquery",))
		for language in ctx.app_languages
		if language["code"] not in ("en", user_lang)
	}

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

