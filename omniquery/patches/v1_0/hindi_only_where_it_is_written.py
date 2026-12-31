"""A survey that named no language was offered in English and Hindi. It is now in English until languages are
chosen, so one that has Hindi wording gets both by name and the others stop offering Hindi."""

import json

import frappe

from omniquery.api.survey import get_translations
from omniquery.api.translations import _survey_texts
from omniquery.services.schema_compiler import calculate_schema_hash, get_effective_template_languages

CHILD = "OmniQuery Supported Language"


def execute():
	named = set(frappe.get_all(CHILD, {"parenttype": ["in", ["OmniQuery Project", "OmniQuery Template"]]}, pluck="parent"))
	for survey in frappe.get_all("OmniQuery Template", ["name", "project"]):
		if survey.name in named or survey.project in named:
			continue
		if _has_hindi(survey.name):
			_name_both(survey.name)
		_offer_what_is_named(survey.name)


def _has_hindi(survey):
	wording = get_translations(survey, "hi")
	return any(translated or source in wording["shared_translations"] for source, translated in _survey_texts(wording))


def _name_both(survey):
	# written straight to the table: a published survey cannot be saved
	for idx, (language, is_default) in enumerate((("en", 0), ("hi", 1)), start=1):
		frappe.get_doc({
			"doctype": CHILD,
			"parent": survey,
			"parenttype": "OmniQuery Template",
			"parentfield": "supported_languages",
			"idx": idx,
			"language": language,
			"language_name": frappe.db.get_value("Language", language, "language_name") or language,
			"is_default": is_default,
		}).db_insert()


def _offer_what_is_named(survey):
	document = frappe.get_doc("OmniQuery Template", survey)
	schema = json.loads(document.compiled_schema_json or "{}")
	if not schema:
		return
	schema["supported_languages"], schema["default_language"] = get_effective_template_languages(document)
	compiled = json.dumps(schema, separators=(",", ":"), sort_keys=True)
	document.db_set(
		{"compiled_schema_json": compiled, "schema_hash_sha256": calculate_schema_hash(compiled)}, update_modified=False
	)
