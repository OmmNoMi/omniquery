"""A photo or signature is answered with the name of its file, {"file": "<id>.webp"}; the picture itself
follows once the interview is in, as the answer's attachment_file."""

import frappe


def answer_file_name(value_json: str | None) -> str | None:
	"""The file an answer names, or None for every other answer."""
	if not value_json or '"file"' not in value_json:
		return None
	value = frappe.parse_json(value_json)
	return value["file"] if isinstance(value, dict) and list(value) == ["file"] and isinstance(value["file"], str) else None
