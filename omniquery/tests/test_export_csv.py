"""What an export puts into a spreadsheet."""

import csv
import io

import frappe
from frappe.tests.utils import FrappeTestCase

from omniquery.api.export import _send_csv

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
