"""A choice that a new version calls something else: the answer it is kept under stays, only its words change.

"Sugarcane" becomes "Cane Sugar" for the people who read it, while answers, conditions, results and
translations go on as they were. A row keeps it in renamed_choices, {new words: answer}. The author says
which new choice is a renamed one (omniquery_versions.js); nothing here guesses.
"""

import json

import frappe
from frappe import _

from omniquery.api.translations import carry_wording
from omniquery.services.schema_compiler import own_choices, parse_choices, parse_json_value


def settle_renamed_choices(rows):
	"""Forgets renames whose words are gone, and refuses two choices kept under one answer."""
	for row in rows:
		renamed = parse_json_value(row.get("renamed_choices"))
		if not renamed:
			continue
		choices = parse_choices(row.options_json)
		if isinstance(choices, list) and all(isinstance(choice, str) for choice in choices):
			renamed = {words: answer for words, answer in renamed.items() if words in choices}
			_refuse_shared_answers(choices, renamed)
		else:
			renamed = {}
		row.renamed_choices = json.dumps(renamed, ensure_ascii=False) if renamed else None
		if row.get("stands_alone") in renamed:
			row.stands_alone = renamed[row.stands_alone]
		for other in rows:
			# chosen by its new words before the author said it is a renamed choice
			if other.get("ask_if_question") == row.question_code and other.get("ask_if_answer") in renamed:
				other.ask_if_answer = renamed[other.ask_if_answer]


def _refuse_shared_answers(choices, renamed):
	kept_for = {}
	for words in choices:
		answer = renamed.get(words, words)
		if answer in kept_for:
			frappe.throw(
				_("“{0}” and “{1}” would be counted as the same answer, “{2}”. Give one of them other words.").format(
					*(frappe.utils.escape_html(text) for text in (kept_for[answer], words, answer))
				),
				title=_("Two Choices, One Answer"),
			)
		kept_for[answer] = words


def carry_renamed_translations(contexts, doc, table=None):
	"""Gives a renamed choice the translations of its earlier words, once: they can be changed after that.

	contexts is {question code: where the record keeps that question's translations}."""
	if not doc.amended_from:
		return
	rows = {row.question_code: row for row in (doc.get(table) if table else [doc]) if row.get("renamed_choices")}
	saved = doc.get_doc_before_save()
	for row in (saved.get(table) if table else [saved]) if saved else []:
		if row.question_code in rows and row.get("renamed_choices") == rows[row.question_code].renamed_choices:
			del rows[row.question_code]
	if not rows:
		return
	original = frappe.get_doc(doc.doctype, doc.amended_from)
	for row in original.get(table) if table else [original]:
		if row.question_code not in rows:
			continue
		options, before = own_choices(row)
		_answers, now = own_choices(rows[row.question_code])
		said = {answer: before.get(answer, answer) for answer in options or [] if isinstance(answer, str)}
		carry_wording(
			contexts[row.question_code],
			{said[answer]: words for answer, words in now.items() if answer in said and said[answer] != words},
		)
