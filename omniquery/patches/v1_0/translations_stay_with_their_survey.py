"""A question's translation was kept under its code alone. It now belongs to one survey, or to the library
question it was made for. Each is given what it shows today; the old rows are left, nothing reads them."""

import frappe

from omniquery.api.translations import _keep_translation, _wording_of
from omniquery.services.schema_compiler import library_context, survey_context


def execute():
	library = {}
	for name in frappe.get_all("OmniQuery Question", pluck="name"):
		question = frappe.get_doc("OmniQuery Question", name)
		library[name] = frappe._dict(code=question.question_code, scope=question.scope, texts=_wording_of(question)[0])
	rows = frappe.get_all("OmniQuery Template Question Reference", ["parent", "question", "question_code"])

	codes = {row.question_code for row in rows} | {question.code for question in library.values()}
	old = frappe.get_all(
		"Translation",
		{"context": ["in", list(codes - {None, ""}) or [""]]},
		["language", "source_text", "translated_text", "context"],
	)
	for translation in old:
		text, code = translation.source_text, translation.context
		holds = {name for name, question in library.items() if question.code == code and text in question.texts}
		contexts = [library_context(name) for name in holds]
		for row in rows:
			shared = row.question in holds and library[row.question].scope != "Survey"
			if row.question_code == code and not shared:
				contexts.append(survey_context(row.parent, code))
		for context in contexts:
			key = {"language": translation.language, "source_text": text, "context": context}
			# run again, it must not undo what was translated since
			if not frappe.db.exists("Translation", key):
				_keep_translation(text, translation.translated_text, translation.language, context)
