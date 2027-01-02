"""Text an author has just put into other words while it had a translation.

A translation is found by the words it was made for, so "Main craft" in place of "Primary craft" shows English
again. Only the author knows whether the translation still fits: the form asks, and nothing here guesses.
"""

import frappe

from omniquery.services.schema_compiler import (
	choice_wording,
	get_effective_template_languages,
	library_context,
	parse_json_value,
	question_contexts,
	resolve_question_label,
)


def note_reworded_texts(doc):
	"""Call in on_update: compares with the save before, or for a new version with the one it came from."""
	earlier = doc.get_doc_before_save()
	if not earlier and doc.flags.in_insert and doc.amended_from:
		earlier = frappe.get_doc(doc.doctype, doc.amended_from)
	doc.flags.reworded = _without_translation(doc, _reworded(earlier, doc)) if earlier else []


def tell_form(doc):
	"""Call in onload, which also runs when a form is only opened."""
	if doc.flags.reworded:
		doc.set_onload("reworded", doc.flags.reworded)


def _reworded(earlier, doc):
	"""[(question code, earlier words, words now)]. A text that only moved is not reworded."""
	before, now = _texts(earlier), _texts(doc)
	said_before, said_now = ({(code, text) for (code, *_part), text in texts.items()} for texts in (before, now))
	return [
		(part[0], before[part], text)
		for part, text in now.items()
		if text and before.get(part) and (part[0], before[part]) not in said_now and (part[0], text) not in said_before
	]


def _texts(doc):
	"""{(question code, which text): words}; a section's texts have no question code, like their translations."""
	if doc.doctype == "OmniQuery Question":
		return _question_texts(doc.question_code, doc, doc.label_en, doc.amended_from)
	texts = {}
	for row in doc.sections:
		texts["", row.section_code, "title"] = row.section_title
		texts["", row.section_code, "description"] = row.description
	for row in doc.questions:
		texts |= _question_texts(row.question_code, row, resolve_question_label(row), doc.amended_from)
	return texts


def _question_texts(code, row, label, is_new_version):
	# a new version asks which choices were renamed, and takes their translations along (renamed_choices.py)
	choices = [] if is_new_version else choice_wording(row.options_json, None)
	unit = (parse_json_value(row.validation_rules_json) or {}).get("unit")
	# a choice is known by its place among as many
	places = {(code, "choice", len(choices), place): str(words) for place, words in enumerate(choices)}
	return {(code, "label"): label, **places, (code, "unit"): unit}


def _without_translation(doc, reworded):
	if not reworded:
		return []
	library = doc.doctype == "OmniQuery Question"
	links = {} if library else {row.question_code: row.question for row in doc.questions}

	def contexts(code):
		if library:
			return [library_context(doc.name)]
		return [*(question_contexts(doc.name, code, links.get(code)) if code else []), doc.name]

	filters = {
		"context": ["in", list({context for code, *_words in reworded for context in contexts(code)})],
		"source_text": ["in", [text for _code, *words in reworded for text in words]],
	}
	if not library:
		filters["language"] = ["in", [language["code"] for language in get_effective_template_languages(doc)[0]]]
	made = {
		(row.language, row.context, row.source_text): row.translated_text
		for row in frappe.get_all("Translation", filters, ["language", "context", "source_text", "translated_text"])
	}
	languages = sorted({language for language, *_key in made})
	names = dict(frappe.get_all("Language", {"name": ["in", languages or [""]]}, ["name", "language_name"], as_list=True))

	kept = []
	for language in languages:
		for code, earlier, words in reworded:
			shown, already = (
				next(filter(None, (made.get((language, context, text)) for context in contexts(code))), None)
				for text in (earlier, words)
			)
			if shown and not already:
				kept.append({
					"language": language, "language_name": names.get(language) or language, "context": code,
					"earlier": earlier, "source_text": words, "translated_text": shown,
				})
	return kept
