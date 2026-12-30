"""What an export puts into a spreadsheet."""

import csv
import io
import json
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase

from omniquery.api.export import _send_csv, _survey_wording

FORMULAS = ["=1+1", "+1+1", "-1+1", "@SUM(A1)", "\t=1+1", "\r=1+1"]


class TestExportCSV(FrappeTestCase):
	def _cells(self, headers, rows):
		_send_csv(headers, rows, "test")
		text = frappe.response["filecontent"].decode("utf-8-sig")
		return list(csv.reader(io.StringIO(text, newline="")))

	def test_typed_text_never_runs_as_a_formula(self):
		sent = self._cells(["Name", *FORMULAS], [["Asha", *FORMULAS]])
		for cell in [*sent[0][1:], *sent[1][1:]]:
			self.assertTrue(cell.startswith("'"), f"{cell!r} would run as a formula")

	def test_ordinary_text_and_numbers_are_unchanged(self):
		row = ["Asha", "a=b", -5, -73.98, 0]
		self.assertEqual(self._cells(["a", "b", "c", "d", "e"], [row])[1], ["Asha", "a=b", "-5", "-73.98", "0"])

	def test_a_renamed_choice_reads_the_same_in_answers_of_every_version(self):
		def survey(name, amended_from, words):
			question = {"question_code": "crop", "label": "Crop", "options": ["Sugarcane"], "options_translations": {"en": [words]}}
			schema = {"sections": [], "questions": [question]}
			return frappe._dict(name=name, amended_from=amended_from, compiled_schema_json=json.dumps(schema))

		first, third = survey("S", None, "Sugarcane"), survey("S-2", "S-1", "Cane Sugar")
		responses = [frappe._dict(survey_template=name) for name in ("S", "S-2")]
		# the version between them has no answers, so it is not among the exported ones
		with patch("frappe.get_all", return_value=[third, first]), patch("frappe.db.get_value", return_value="S"):
			_labels, words = _survey_wording(responses)
		self.assertEqual({name: words[name, "crop"]["Sugarcane"] for name in ("S", "S-2")}, {"S": "Cane Sugar", "S-2": "Cane Sugar"})
