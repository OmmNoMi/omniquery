import unittest

from omniquery.tests.utils import _without_empty_matches


class TestCleanupNeverMatchesEmptyRows(unittest.TestCase):
	"""Frappe turns ["in", [""]] into IFNULL(field, '') IN (''), which matches every row without a value.
	A cleanup spec whose list found nothing must delete nothing (9 Dec 2026: one reached every Platform
	question). Pure checks only, so a regression here can never delete shared rows."""

	def test_a_list_that_found_nothing_matches_nothing(self):
		for empty in ([""], [], [None], ["", None], ""):
			self.assertIsNone(_without_empty_matches({"survey_template": ["in", empty]}), empty)

	def test_the_found_values_stay_and_the_blank_goes(self):
		self.assertEqual(
			_without_empty_matches({"name": ["in", ["a", "", "b"]], "docstatus": 1}),
			{"name": ["in", ["a", "b"]], "docstatus": 1},
		)

	def test_other_filters_pass_through(self):
		filters = {"title": ["like", "Issue 47 %"], "project": "PROJ-1", "status": ["!=", ""]}
		self.assertEqual(_without_empty_matches(filters), filters)
