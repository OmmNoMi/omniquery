"""An answer as a person reads it, whatever kind of question it was. The export and the results read the stored parts."""

import json

from frappe import _

from omniquery.services.answer_files import answer_file_name


def answer_in_words(item) -> str:
	if item.value_text or not item.value_json:
		# an unanswered number is stored as 0, and a real 0 is kept in value_text too
		return item.value_text or (str(item.value_numeric).removesuffix(".0") if item.value_numeric else "")
	try:
		value = json.loads(item.value_json)
		if answer_file_name(item.value_json):
			return _("Picture received") if item.attachment_file else _("Not received yet")
	except ValueError:
		return item.value_json
	if isinstance(value, dict):
		return "\n".join(f"{name}: {_joined(part)}" for name, part in value.items())
	if isinstance(value, list) and any(isinstance(part, dict) for part in value):
		return "\n".join(_joined(row) for row in value)
	return _joined(value)


def _joined(value) -> str:
	if isinstance(value, dict):
		return ", ".join(f"{name}: {_joined(part)}" for name, part in value.items())
	if isinstance(value, list):
		return ", ".join(_joined(part) for part in value)
	return "" if value is None else str(value)
