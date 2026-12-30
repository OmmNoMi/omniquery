"""What a project shows people outside its team: no small group, no other project, and only what was ticked."""

import io
import itertools
import json
from collections import defaultdict
from contextlib import contextmanager

import frappe
import openpyxl

from omniquery.api.dashboards import count_interviews, download_excel, get_shareable, get_shared, share
from omniquery.api.results import get_results
from omniquery.omniquery.dashboard_chart_source.omniquery_shared_results import omniquery_shared_results as source
from omniquery.services.results import without_small_groups
from omniquery.services.shared_results import COUNT, OVER_TIME, bar_words, shared_dashboard, shareable_items
from omniquery.tests.test_results import SCHEMA, ResultsCase
from omniquery.tests.test_workspace_access import ADMIN, DUAL, MANAGER, MEMBER, NEWCOMER, OTHER, SITE
from omniquery.tests.utils import delete_test_docs

VIEWER = NEWCOMER
SHARED = ("Dashboard", "Dashboard Chart", "Number Card")
SMALL = 3


def question(counts, kind="choice", **more):
	bars = [{"label": f"Answer {i}", "count": count} for i, count in enumerate(counts)]
	return {"code": "q", "label": "Q", "section": "S", "kind": kind, "answered": sum(counts), "bars": bars, **more}


def outside(asked, smallest=SMALL):
	return without_small_groups({"questions": [asked]}, smallest)["questions"][0]


class TestSmallGroups(frappe.tests.utils.FrappeTestCase):
	def test_no_tally_gives_a_hidden_count_away(self):
		"""Anyone may know this rule and the total. Whatever they see must fit at least two different counts."""
		for answers, most in ((2, 8), (3, 8), (4, 6)):
			tallies = defaultdict(list)
			for counts in itertools.product(range(most + 1), repeat=answers):
				if SMALL <= sum(counts) <= most:
					tallies[json.dumps(outside(question(counts, average=1.5, median=1)))].append(counts)
			for seen, possible in tallies.items():
				for i, bar in enumerate(json.loads(seen)["bars"]):
					if bar["count"] is None:
						self.assertGreater(len({counts[i] for counts in possible}), 1, seen)
					else:
						self.assertFalse(0 < bar["count"] < SMALL, seen)

	def test_an_average_and_single_values_go_with_the_hidden_answers(self):
		seen = outside(question([9, 9, 1], "rating", average=1.6, median=2, lowest=1, highest=3))
		self.assertFalse({"average", "median", "lowest", "highest"} & set(seen))
		self.assertEqual(outside(question([9, 9], "rating", average=1.5))["average"], 1.5)

	def test_a_number_only_a_few_gave_is_not_named(self):
		seen = outside(question([12, 9, 1], "number"))
		self.assertEqual([bar["count"] for bar in seen["bars"]], [12, 10])
		self.assertNotIn("Answer 2", json.dumps(seen))

	def test_a_question_few_people_answered_shows_nothing(self):
		seen = outside(question([1, 1]))
		self.assertEqual(seen, {"code": "q", "label": "Q", "section": "S", "kind": "choice", "answered": None})

	def test_other_counts_as_an_answer(self):
		seen = outside({**question([9, 9]), "answered": 19, "other": 1})
		self.assertNotIn("other", seen)
		self.assertIsNone(seen["bars"][-1]["count"])

	def test_number_groups_read_as_words(self):
		for bar, words in (
			({"from": 5, "to": 10, "below": True}, "5 to below 10"),
			({"from": 2.5, "to": 5, "below": True}, "2.5 to below 5"),
			({"from": 3, "to": 3, "below": False}, "3"),
		):
			self.assertEqual(bar_words(bar), words)

	def test_zero_and_one_hide_nothing(self):
		for smallest in (0, 1):
			self.assertEqual(outside(question([1, 1], lowest=1), smallest), question([1, 1], lowest=1))


class TestSharing(ResultsCase):
	def setUp(self):
		super().setUp()
		self.project = self.records["A"]["OmniQuery Project"]
		self.addCleanup(self.clear)
		frappe.db.set_value("OmniQuery Template", self.survey, "compiled_schema_json", json.dumps(SCHEMA))
		project = frappe.get_doc("OmniQuery Project", self.project)
		if VIEWER not in [member.user for member in project.members]:
			project.append("members", {"user": VIEWER, "project_role": "Project Viewer"})
		project.update({"smallest_group": SMALL, "shared_answers": "All except rejected"}).save()
		for day, water in enumerate(["Tap"] * 4 + ["Well"] * 3 + ["River"] * 3, 1):
			self.answer(day=f"2026-12-{day:02}", water=water, note="private words")
		frappe.clear_cache(user=VIEWER)

	@contextmanager
	def acting_as(self, user):
		self.as_user(user)
		try:
			yield
		finally:
			frappe.set_user("Administrator")

	def clear(self):
		frappe.set_user("Administrator")
		delete_test_docs([(doctype, {"omniquery_project": self.project}) for doctype in SHARED])

	def share(self, *items, user=MANAGER):
		with self.acting_as(user):
			return share(self.survey, json.dumps(items))

	def made(self):
		return {doctype: frappe.get_all(doctype, {"omniquery_project": self.project}, pluck="name", order_by="creation") for doctype in SHARED}

	def chart(self, show, survey=None, **more):
		return source.get(filters=json.dumps({"survey": survey or self.survey, "show": show, **more}))

	def test_only_answers_that_can_be_counted_are_offered(self):
		offered = [item["value"] for item in shareable_items(self.survey)]
		self.assertEqual(offered, [COUNT, OVER_TIME, "water", "needs", "treated", "minutes", "happy"])

	def test_ticks_become_the_dashboard_and_come_back(self):
		name = self.share(COUNT, OVER_TIME, "water")
		self.assertEqual({k: len(v) for k, v in self.made().items()}, {"Dashboard": 1, "Dashboard Chart": 2, "Number Card": 1})
		with self.acting_as(MANAGER):
			ticked = [item["value"] for item in get_shareable(self.survey) if item["checked"]]
		self.assertEqual(ticked, [COUNT, OVER_TIME, "water"])
		self.assertEqual(self.share(COUNT, OVER_TIME, "water"), name)

	def test_a_kept_chart_stays_as_the_team_changed_it_and_an_unticked_one_goes(self):
		self.share("water", "happy")
		water = next(name for name in self.made()["Dashboard Chart"] if name.startswith("Water"))
		frappe.db.set_value("Dashboard Chart", water, "type", "Pie")
		self.share("water", "minutes")
		charts = self.made()["Dashboard Chart"]
		self.assertEqual((len(charts), frappe.db.get_value("Dashboard Chart", water, "type")), (2, "Pie"))
		self.assertIsNone(self.share())
		self.assertEqual(self.made(), {doctype: [] for doctype in SHARED})

	def test_only_the_people_who_run_the_project_share(self):
		for user in (ADMIN, MANAGER, SITE):
			self.assertTrue(self.share("water", user=user))
		for user in (VIEWER, MEMBER, OTHER):
			for call in (lambda: get_shareable(self.survey), lambda: share(self.survey, ["water"])):
				with self.acting_as(user), self.assertRaises(frappe.PermissionError):
					call()

	def test_the_dashboard_is_read_by_its_project_and_changed_by_who_runs_it(self):
		self.share(COUNT, "water")
		for doctype, names in self.made().items():
			for user, reads in ((VIEWER, True), (MANAGER, True), (OTHER, False), (MEMBER, False)):
				with self.subTest(doctype=doctype, user=user), self.acting_as(user):
					self.assertEqual(frappe.has_permission(doctype, "read", names[0]), reads)
					listed = frappe.get_list(doctype, filters={"name": names[0]})
					# Frappe leaves custom charts out of the list for everyone but its own managers
					self.assertEqual(bool(listed), reads and doctype != "Dashboard Chart")
					self.assertFalse(user != MANAGER and frappe.has_permission(doctype, "write", names[0]))

	def test_a_dashboard_manager_changes_only_dashboards_of_projects_they_run(self):
		name = self.share("water")
		for user, changes in ((MANAGER, True), (VIEWER, False), (OTHER, False)):
			frappe.get_doc("User", user).add_roles("Dashboard Manager")
			with self.subTest(user=user), self.acting_as(user):
				self.assertEqual(frappe.has_permission("Dashboard", "write", name), changes)

	def test_a_dashboard_of_no_project_is_left_to_frappe(self):
		name = frappe.get_doc({"doctype": "Dashboard", "dashboard_name": "WsAccess plain"}).insert().name
		self.addCleanup(delete_test_docs, [("Dashboard", {"name": name})])
		for user in (VIEWER, OTHER):
			with self.acting_as(user):
				self.assertTrue(frappe.has_permission("Dashboard", "read", name))
				self.assertTrue(frappe.get_list("Dashboard", filters={"name": name}))
				self.assertIsNone(get_shared(name))

	def test_every_way_to_the_figures_checks_the_survey(self):
		name = self.share(COUNT, "water")
		ways = {
			"chart": lambda: self.chart("water"),
			"over time": lambda: self.chart(OVER_TIME),
			"card": lambda: count_interviews(json.dumps({"survey": self.survey})),
			"report": lambda: shared_dashboard(name),
			"excel": lambda: download_excel(name),
			"print": lambda: frappe.get_print("Dashboard", name, "OmniQuery Client Report"),
		}
		for way, get in ways.items():
			with self.subTest(way=way):
				with self.acting_as(VIEWER):
					get()
				for user in (OTHER, MEMBER):
					with self.acting_as(user), self.assertRaises(frappe.PermissionError):
						get()

	def test_a_chart_pointed_at_another_project_shows_nothing_of_it(self):
		name = self.share("water")
		theirs = self.records["B"]["OmniQuery Template"]
		filters = json.dumps({"survey": theirs, "show": OVER_TIME})
		frappe.db.set_value("Dashboard Chart", self.made()["Dashboard Chart"][0], "filters_json", filters)
		with self.acting_as(VIEWER):
			self.assertEqual(shared_dashboard(name)["surveys"], [])
			with self.assertRaises(frappe.PermissionError):
				self.chart(OVER_TIME, survey=theirs)

	def test_outside_the_team_small_groups_are_hidden_everywhere(self):
		self.answer(water="Lake")
		name = self.share("water")
		with self.acting_as(VIEWER):
			chart = self.chart("water")
			rows = shared_dashboard(name)["surveys"][0]["questions"][0]["rows"]
			page = next(q for q in get_results(self.survey)["questions"] if q["code"] == "water")
		self.assertEqual(chart["datasets"][0]["values"], [4, 0])
		self.assertEqual(chart["labels"][-1], "3 not shown")
		self.assertEqual([row["count"] for row in rows], [4, None, None, None])
		self.assertEqual([bar["count"] for bar in page["bars"]], [4, None, None, None])
		with self.acting_as(MANAGER):
			team = next(q for q in get_results(self.survey)["questions"] if q["code"] == "water")
		self.assertEqual((team["other"], team["answered"]), (1, 11))

	def test_nothing_sent_with_a_chart_narrows_it_to_one_person(self):
		whole = self.chart("water")
		self.assertEqual(self.chart("water", from_date="2026-12-01", to_date="2026-12-01", status="Approved"), whole)

	def test_approved_only(self):
		frappe.db.set_value("OmniQuery Project", self.project, "shared_answers", "Approved only")
		self.assertEqual(count_interviews({"survey": self.survey})["value"], 0)
		for _i in range(SMALL):
			self.answer("Approved", water="Tap")
		self.assertEqual(self.chart("water")["datasets"][0]["values"], [3, 0, 0])

	def test_the_report_and_the_excel_file_hold_what_was_ticked_and_no_more(self):
		name = self.share(COUNT, "water")
		with self.acting_as(VIEWER):
			html = frappe.get_print("Dashboard", name, "OmniQuery Client Report")
			download_excel(name)
		sheet = openpyxl.load_workbook(io.BytesIO(frappe.response.pop("filecontent"))).active
		excel = [list(row) for row in sheet.iter_rows(values_only=True)]
		self.assertIn("Test WsAccess A", html)
		self.assertIn("4 (40%)", html)
		self.assertEqual([row[3:6] for row in excel[2:]], [["Tap", 4, 40], ["Well", 3, 30], ["River", 3, 30]])
		for text in (html, json.dumps(excel)):
			for never in ("Happy", "Minutes", "private words", "field_a"):
				self.assertNotIn(never, text)

	def test_words_from_a_survey_cannot_become_markup_or_a_formula(self):
		schema = json.loads(json.dumps(SCHEMA))
		schema["questions"][1].update(label="<img src=x>", options=["=1+1", "Tap", "Well", "River"])
		frappe.db.set_value("OmniQuery Template", self.survey, "compiled_schema_json", json.dumps(schema))
		name = self.share("water")
		self.assertNotIn("<img src=x>", frappe.get_print("Dashboard", name, "OmniQuery Client Report"))
		download_excel(name)
		sheet = openpyxl.load_workbook(io.BytesIO(frappe.response.pop("filecontent"))).active
		self.assertNotIn("f", {cell.data_type for row in sheet.iter_rows() for cell in row})

	def test_a_deleted_project_takes_its_dashboard_along(self):
		self.share(COUNT, "water")
		frappe.get_doc("OmniQuery Project", self.project).run_method("on_trash")
		self.assertEqual(self.made(), {doctype: [] for doctype in SHARED})

	def test_a_new_project_hides_small_groups(self):
		project = frappe.new_doc("OmniQuery Project")
		self.assertEqual((project.smallest_group, project.shared_answers), (5, "All except rejected"))
