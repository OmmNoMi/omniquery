"""What the Results page counts, who may see it, and that an export holds every answer."""

import csv
import io
import json
from unittest.mock import patch

import frappe

from omniquery.api import export
from omniquery.api.results import get_results, get_surveys
from omniquery.api.survey import get_bootstrap_data, list_active_templates, user_can_fill_in
from omniquery.api.sync import batch_push, resolve_surveyor, sync_draft
from omniquery.services.idempotency import new_key
from omniquery.services.results import _choice, earlier_versions, question_kind, survey_results
from omniquery.tests.test_workspace_access import (
	ADMIN,
	DUAL,
	FIELD_A,
	FIELD_B,
	MANAGER,
	MEMBER,
	NEWCOMER,
	OTHER,
	RESPONSE,
	SITE,
	TwoWorkspaces,
)
from omniquery.tests.utils import delete_test_docs

QUESTIONS = [
	{
		"question_code": "note",
		"label": "Anything else?",
		"section_code": "end",
		"field_category": "Text Input",
	},
	{
		"question_code": "water",
		"label": "Water source",
		"section_code": "start",
		"options": ["Tap", "Well", "River"],
	},
	{
		"question_code": "needs",
		"label": "Needs",
		"section_code": "start",
		"field_category": "Choice (Multi)",
		"options": [{"value": "rd", "label": "Road"}, {"value": "sc", "label": "School"}],
	},
	{"question_code": "treated", "label": "Treated?", "section_code": "start", "control_variant": "Switch"},
	{"question_code": "minutes", "label": "Minutes", "section_code": "start", "field_type": "Integer"},
	{
		"question_code": "happy",
		"label": "Happy",
		"section_code": "start",
		"control_variant": "Rating",
		"rating_max": 5,
	},
	{"question_code": "visited", "label": "Visited on", "section_code": "start", "field_type": "Date"},
]
SCHEMA = {
	"sections": [
		{"section_code": "end", "section_title": "End", "display_order": 2},
		{"section_code": "start", "section_title": "Start", "display_order": 1},
	],
	"questions": QUESTIONS,
}
SECRET = "Asha Devi, house 12"


class ResultsCase(TwoWorkspaces):
	"""Two workspaces, plus a survey in A whose answers each test writes."""

	def setUp(self):
		super().setUp()
		self.survey = self.records["A"]["OmniQuery Template"]
		delete_test_docs([(RESPONSE, {"survey_template": self.survey})])

	def answer(self, status="Submitted", day="2026-12-01", survey=None, **answers):
		survey = survey or self.survey
		doc = frappe.get_doc(
			{
				"doctype": RESPONSE,
				"idempotency_key": new_key(),
				"survey_template": survey,
				"template_version": 1,
				"surveyor": resolve_surveyor(FIELD_A),
				"survey_status": "Submitted",
				"docstatus": 1,
				"captured_at_local": f"{day} 09:00:00",
				"items": [self.item(code, value) for code, value in answers.items()],
			}
		).insert(ignore_permissions=True)
		frappe.db.set_value(RESPONSE, doc.name, "survey_status", status)
		return doc.name

	def item(self, code, value):
		column = "value_json" if isinstance(value, list | dict) else "value_text"
		return {
			"question_code": code,
			"question_label": code,
			column: json.dumps(value) if column == "value_json" else str(value),
		}

	def results(self, **filters):
		found = survey_results(self.survey, SCHEMA, **filters)
		return {**found, "questions": {q["code"]: q for q in found["questions"]}}

	def bars(self, code, **filters):
		return {
			b.get("label", b.get("from")): b["count"]
			for b in self.results(**filters)["questions"][code]["bars"]
		}


class TestResults(ResultsCase):
	def test_each_question_has_the_kind_that_suits_it(self):
		kinds = {q["question_code"]: question_kind(q) for q in QUESTIONS}
		self.assertEqual(
			kinds,
			{
				"note": "text",
				"water": "choice",
				"needs": "choices",
				"treated": "choice",
				"minutes": "number",
				"happy": "rating",
				"visited": "date",
			},
		)

	def test_a_picture_is_counted_as_answered_and_never_averaged(self):
		for field_type in ("Photo Upload", "Digital Signature"):
			self.assertEqual(question_kind({"field_type": field_type}), "file")

	def test_questions_come_in_the_order_they_are_asked(self):
		asked = [q["code"] for q in survey_results(self.survey, SCHEMA)["questions"]]
		self.assertEqual(asked, ["water", "needs", "treated", "minutes", "happy", "visited", "note"])

	def test_everychoice_words_choice_is_listed_and_the_rest_is_other(self):
		for value in ("Tap", "Tap", "River", "Sea"):
			self.answer(water=value)
		self.assertEqual(self.bars("water"), {"Tap": 2, "Well": 0, "River": 1})
		question = self.results()["questions"]["water"]
		self.assertEqual((question["other"], question["answered"]), (1, 4))

	def test_one_person_counts_once_in_each_choice_they_made(self):
		self.answer(needs=["rd", "sc"])
		self.answer(needs=["rd", "rd"])
		self.answer(needs=[])
		self.assertEqual(self.bars("needs"), {"Road": 2, "School": 1})
		self.assertEqual(self.results()["questions"]["needs"]["answered"], 2)

	def test_a_shared_choice_list_reads_in_words_not_codes(self):
		question = {
			"options": ["very_satisfied", "no_opinion"],
			"options_translations": {"en": ["Very satisfied", "No opinion"], "hi": ["बहुत संतुष्ट", "कोई राय नहीं"]},
		}
		self.assertEqual(
			_choice(question, {("very_satisfied", ""): 2})["bars"],
			[{"label": "Very satisfied", "count": 2}, {"label": "No opinion", "count": 0}],
		)

	def test_a_switch_reads_yes_and_no(self):
		self.answer(treated=True)
		self.answer(treated=False)
		self.answer(treated=False)
		self.assertEqual(self.bars("treated"), {"Yes": 1, "No": 2})

	def test_a_number_that_is_zero_counts_and_text_does_not(self):
		for value in (0, 10, "a while", "nan"):
			self.answer(minutes=value)
		question = self.results()["questions"]["minutes"]
		self.assertEqual(
			(question["average"], question["median"], question["lowest"], question["highest"]), (5, 5, 0, 10)
		)

	def test_many_numbers_are_grouped_and_none_is_lost(self):
		values = [0, 0.5, 3, 7, 12, 18, 40, 99, 100, 100]
		for value in values:
			self.answer(minutes=value)
		groups = self.results()["questions"]["minutes"]["bars"]
		self.assertLessEqual(len(groups), 8)
		for group in groups:
			self.assertEqual(group["count"], sum(group["from"] <= v < group["to"] for v in values), group)
		self.assertEqual(sum(g["count"] for g in groups), len(values))

	def test_a_rating_shows_its_whole_scale(self):
		for value in (5, 4, 4):
			self.answer(happy=value)
		self.assertEqual(self.bars("happy"), {"1": 0, "2": 0, "3": 0, "4": 2, "5": 1})
		self.assertEqual(self.results()["questions"]["happy"]["average"], 4.33)

	def test_dates_give_the_first_and_last(self):
		for day in ("2026-03-09", "2026-01-31"):
			self.answer(visited=day)
		question = self.results()["questions"]["visited"]
		self.assertEqual((question["earliest"], question["latest"]), ("2026-01-31", "2026-03-09"))

	def test_drafts_and_rejected_answers_are_left_out(self):
		for status in ("Approved", "Submitted", "Rejected", "Draft"):
			self.answer(status=status, water="Tap")
		found = self.results()
		self.assertEqual((found["responses"], self.bars("water")["Tap"]), (2, 2))
		self.assertEqual(found["by_status"], {"Approved": 1, "Submitted": 1, "Rejected": 1})
		self.assertEqual(self.bars("water", status="Rejected")["Tap"], 1)
		self.assertEqual(self.results(status="Draft")["responses"], 0)

	def test_dates_narrow_the_answers_both_ends_included(self):
		for day in ("2026-12-01", "2026-12-02", "2026-12-03"):
			self.answer(day=day, water="Tap")
		found = self.results(from_date="2026-12-02", to_date="2026-12-03")
		self.assertEqual(
			(found["responses"], self.bars("water", from_date="2026-12-02", to_date="2026-12-02")["Tap"]),
			(2, 1),
		)
		self.assertEqual([p["date"] for p in found["over_time"]["periods"]], ["2026-12-02", "2026-12-03"])

	def test_a_day_without_answers_is_a_gap(self):
		for day in ("2026-12-01", "2026-12-04", "2026-12-04"):
			self.answer(day=day)
		self.assertEqual([p["count"] for p in self.results()["over_time"]["periods"]], [1, 0, 0, 2])

	def test_a_long_survey_or_one_wrong_date_never_draws_hundreds_of_bars(self):
		for first, timegrain, bars in (
			("2026-10-01", "Daily", 62),
			("2026-09-30", "Monthly", 4),
			("1970-01-01", "Yearly", 57),
		):
			with self.subTest(first=first):
				delete_test_docs([(RESPONSE, {"survey_template": self.survey})])
				for day in (first, "2026-12-01", "2026-12-01"):
					self.answer(day=day)
				found = self.results()["over_time"]
				self.assertEqual((found["timegrain"], len(found["periods"])), (timegrain, bars))
				self.assertEqual((found["periods"][0]["count"], found["periods"][-1]["count"]), (1, 2))

	def test_written_answers_never_leave_the_server(self):
		self.answer(note=SECRET, water=SECRET, needs=[SECRET], minutes=SECRET, visited=SECRET)
		self.assertNotIn(SECRET, json.dumps(self.results()))

	def test_no_answers_is_not_an_error(self):
		found = self.results()
		self.assertEqual((found["responses"], found["over_time"]["periods"]), (0, []))


class TestWhoSeesResults(ResultsCase):
	def test_only_people_who_may_read_the_answers_get_results(self):
		other = self.records["B"]["OmniQuery Template"]
		for user in (ADMIN, MANAGER, DUAL, SITE):
			self.as_user(user)
			self.assertIn(self.survey, [s.name for s in get_surveys()], user)
			get_results(self.survey)
		for user in (ADMIN, MANAGER):
			self.as_user(user)
			self.assertNotIn(other, [s.name for s in get_surveys()], user)
			self.assertRaises(frappe.PermissionError, get_results, other)
		for user in (MEMBER, NEWCOMER, FIELD_A, FIELD_B, OTHER, "Guest"):
			self.as_user(user)
			self.assertRaises(frappe.PermissionError, get_results, self.survey)

	def test_an_unknown_survey_is_refused_like_a_forbidden_one(self):
		self.as_user(ADMIN)
		self.assertRaises(frappe.PermissionError, get_results, "no-such-survey")

	def test_a_workspace_admin_without_projects_gets_an_empty_list(self):
		self.as_user(ADMIN)
		with patch("omniquery.permissions.get_managed_projects", return_value=[]):
			self.assertEqual(get_surveys(), [])
			self.assertRaises(frappe.PermissionError, get_results, self.survey)

	def test_a_viewer_sees_results_and_cannot_export(self):
		self.join(NEWCOMER, "Project Viewer")
		self.assertEqual([s.name for s in get_surveys()], [self.survey])
		self.assertFalse(get_results(self.survey)["can_export"])
		self.as_user(ADMIN)
		self.assertTrue(get_results(self.survey)["can_export"])

	def test_exporting_another_project_does_not_let_a_viewer_export_this_one(self):
		self.join(NEWCOMER, "Project Analyst", site="B")
		self.join(NEWCOMER, "Project Viewer")
		self.assertTrue(get_results(self.records["B"]["OmniQuery Template"])["can_export"])
		self.assertFalse(get_results(self.survey)["can_export"])

	def join(self, user, role, site="A"):
		self.as_user("Administrator")
		project = frappe.get_doc("OmniQuery Project", self.records[site]["OmniQuery Project"])
		project.set("members", [m for m in project.members if m.user != user])
		project.append("members", {"user": user, "project_role": role})
		project.save(ignore_permissions=True)
		self.as_user(user)


class TestWhoFillsIn(TestWhoSeesResults):
	# the parent's tests run once, in the parent
	test_only_people_who_may_read_the_answers_get_results = None
	test_an_unknown_survey_is_refused_like_a_forbidden_one = None
	test_a_viewer_sees_results_and_cannot_export = None
	test_exporting_another_project_does_not_let_a_viewer_export_this_one = None

	def setUp(self):
		super().setUp()
		# sync commits its audit log, which would end the savepoint each test rolls back to
		commit = patch.object(frappe.db, "commit")
		commit.start()
		self.addCleanup(commit.stop)

	def push(self):
		answer = {
			"idempotency_key": new_key(),
			"survey_template": self.survey,
			"template_version": 1,
			"responses": {},
		}
		draft = sync_draft(data={"draft": {**answer, "idempotency_key": new_key()}})["status"]
		return batch_push(submissions=[answer])["results"][0]["status"], draft

	def test_only_a_role_that_collects_may_submit(self):
		collects = {
			"Project Admin": True,
			"Project Manager": True,
			"Project User": True,
			"Project Analyst": False,
			"Project Viewer": False,
		}
		roles = frappe.get_meta("OmniQuery Project Member").get_field("project_role").options.split("\n")
		self.assertEqual(set(roles), set(collects), "decide whether the new role collects")
		frappe.db.set_value("OmniQuery Template", self.survey, "status", "Published")
		for role, allowed in collects.items():
			with self.subTest(role=role):
				self.join(NEWCOMER, role)
				self.assertEqual([status != "REJECTED" for status in self.push()], [allowed, allowed])
				self.assertEqual(self.survey in [t["name"] for t in list_active_templates()], allowed)
				self.assertEqual(
					self.survey in [t["name"] for t in get_bootstrap_data()["templates"]], allowed
				)

	def test_managers_and_a_public_survey_stay_open(self):
		for user in (ADMIN, MANAGER, "Administrator"):
			self.assertTrue(user_can_fill_in(self.survey, user), user)
		self.assertFalse(user_can_fill_in(self.survey, FIELD_B))
		frappe.db.set_value("OmniQuery Template", self.survey, "is_public", 1)
		for user in (FIELD_B, "Guest"):
			self.assertTrue(user_can_fill_in(self.survey, user), user)


class TestVersionsCountedTogether(ResultsCase):
	"""Version 2 renames Tap, drops Well and the note, and asks one question more."""

	def setUp(self):
		super().setUp()
		self.newer = frappe.copy_doc(frappe.get_doc("OmniQuery Template", self.survey))
		self.newer.update({"docstatus": 0, "status": "Draft", "amended_from": self.survey})
		self.newer.insert(ignore_permissions=True)
		self.addCleanup(self.remove_newer)
		asked = [q for q in QUESTIONS if q["question_code"] != "note"]
		water = {"options": ["Tap"], "options_translations": {"en": ["Piped"]}}
		asked = [{**q, **water} if q["question_code"] == "water" else q for q in asked]
		asked.append({"question_code": "days", "label": "Days of food", "section_code": "end", "field_type": "Number"})
		for survey, questions in ((self.survey, QUESTIONS), (self.newer.name, asked)):
			schema = json.dumps({**SCHEMA, "questions": questions})
			frappe.db.set_value("OmniQuery Template", survey, "compiled_schema_json", schema)
		frappe.db.set_value("OmniQuery Template", self.newer.name, "docstatus", 1)
		self.answer(water="Tap", note="ok")
		self.answer(water="Well")
		self.answer(survey=self.newer.name, water="Tap", days=3)

	def remove_newer(self):
		frappe.set_user("Administrator")
		delete_test_docs([(RESPONSE, {"survey_template": self.newer.name}), ("OmniQuery Template", {"name": self.newer.name})])

	def seen_by(self, user, **filters):
		self.as_user(user)
		found = get_results(self.newer.name, **filters)
		return {**found, "questions": {q["code"]: q for q in found["questions"]}}

	def test_answers_of_every_version_stand_under_the_newest_wording(self):
		found = self.seen_by(MANAGER, with_earlier=True)
		self.assertEqual((found["responses"], found["earlier_versions"]), (3, [self.survey]))
		water = {bar["label"]: bar["count"] for bar in found["questions"]["water"]["bars"]}
		self.assertEqual((water, found["questions"]["water"]["other"]), ({"Piped": 2, "Well": 1, "River": 0}, 0))

	def test_a_question_counts_only_the_people_who_were_asked(self):
		found = self.seen_by(MANAGER, with_earlier=True)["questions"]
		self.assertEqual({code: (found[code]["answered"], found[code]["asked"]) for code in ("water", "days", "note")}, {"water": (3, 3), "days": (1, 1), "note": (1, 2)})

	def test_one_version_alone_is_still_there(self):
		found = self.seen_by(MANAGER)
		self.assertEqual((found["responses"], "note" in found["questions"]), (1, False))

	def test_people_outside_the_team_read_one_version_at_a_time(self):
		with patch("omniquery.api.results._can_export", return_value=False):
			found = self.seen_by(MANAGER, with_earlier=True)
		self.assertEqual((found["responses"], found["earlier_versions"]), (1, []))

	def test_a_version_of_another_project_is_not_counted(self):
		frappe.db.set_value("OmniQuery Template", self.survey, "project", self.records["B"]["OmniQuery Project"])
		self.assertEqual(earlier_versions(self.newer.name), [])

	def test_the_version_in_use_comes_before_the_one_it_replaced(self):
		self.as_user(MANAGER)
		names = [s.name for s in get_surveys()]
		self.assertLess(names.index(self.newer.name), names.index(self.survey))

	def test_the_export_holds_the_same_answers(self):
		self.as_user(MANAGER)
		for with_earlier, rows in ((1, 3), (0, 1)):
			found = export.export_flattened_responses(template_name=self.newer.name, format="json", with_earlier=with_earlier)
			self.assertEqual(len(found["rows"]), rows)


class TestExportIsComplete(ResultsCase):
	def exported(self, **filters):
		self.as_user(MANAGER)
		export.export_flattened_responses(template_name=self.survey, **filters)
		return list(
			csv.DictReader(io.StringIO(frappe.response["filecontent"].decode("utf-8-sig"), newline=""))
		)

	def test_no_answer_is_left_out_however_many_batches_it_takes(self):
		made = {self.answer(water="Tap") for _ in range(5)}
		with patch.object(export, "BATCH", 2):
			rows = self.exported()
		self.assertEqual({row["Response ID"] for row in rows}, made)
		self.assertEqual({row["water [water]"] for row in rows}, {"Tap"})
		limits = []
		real = frappe.get_list

		def get_list(doctype, *args, **kwargs):
			if doctype == RESPONSE:
				limits.append(kwargs.get("limit"))
			return real(doctype, *args, **kwargs)

		with patch.object(frappe, "get_list", side_effect=get_list):
			self.exported()
		self.assertEqual(limits, [0], "an export with a limit drops rows without saying so")

	def test_a_status_and_dates_give_the_answers_the_page_counts(self):
		for status, day in (
			("Approved", "2026-12-01"),
			("Submitted", "2026-12-02"),
			("Rejected", "2026-12-02"),
		):
			self.answer(status=status, day=day)
		self.assertEqual(
			{r["Status"] for r in self.exported(status="Approved,Submitted")}, {"Approved", "Submitted"}
		)
		self.assertEqual(
			[
				r["Status"]
				for r in self.exported(
					status="Approved,Submitted", from_date="2026-12-02", to_date="2026-12-02"
				)
			],
			["Submitted"],
		)

	def test_choices_read_as_words_and_an_empty_answer_stays_empty(self):
		self.answer(needs=["Road", "School"], minutes=0, note="")
		row = self.exported()[0]
		self.assertEqual(
			(row["needs [needs]"], row["minutes [minutes]"], row["note [note]"]), ("Road; School", "0", "")
		)

	def test_a_shared_choice_list_is_exported_in_words_of_its_own_survey(self):
		words = {"needs": {"very_bad": "Very bad", "no_view": "No view"}, "water": {"tap": "Piped water"}}
		schema = json.loads(json.dumps(SCHEMA))
		for question in schema["questions"]:
			if said := words.get(question["question_code"]):
				question.update(options=list(said), options_translations={"en": list(said.values())})
		frappe.db.set_value("OmniQuery Template", self.survey, "compiled_schema_json", json.dumps(schema))
		self.answer(needs=["very_bad", "no_view", "Other: a well"], water="tap")
		row = next(iter(self.exported()))
		found = {heading.split("[")[-1]: value for heading, value in row.items()}
		self.assertEqual((found["needs]"], found["water]"]), ("Very bad; No view; Other: a well", "Piped water"))

	def test_headings_use_the_survey_wording_in_its_order(self):
		frappe.db.set_value("OmniQuery Template", self.survey, "compiled_schema_json", json.dumps(SCHEMA))
		self.answer(note="ok", minutes=3, water="Tap")
		self.assertEqual(
			list(self.exported()[0])[-3:],
			["Water source [water]", "Minutes [minutes]", "Anything else? [note]"],
		)
