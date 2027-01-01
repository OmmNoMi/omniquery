"""OmniDesk cards for OmniQuery's lists, and the totals they show. OmniQuery works without OmniDesk."""

import re
from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase

from frappe.utils import add_days, getdate, now_datetime, nowdate

from omniquery.api.card_details import (
	MAX_CARDS,
	ABOUT_LENGTH,
	ROLE_WORDS,
	QUIET,
	SOON,
	_about,
	_choices,
	_dates,
	_first_answer,
	_asks,
	_newer,
	_next_step,
	_open_to,
	_survey_step,
	_pace,
	_people,
	_places,
	_progress,
	_project_progress,
	_question_step,
	_shared,
	_team_roles,
	_time_left,
	get_card_details,
	get_project_filters,
	get_question_filters,
	get_survey_filters,
)
from omniquery.card_layouts import LAYOUTS, PROJECT_STEPS, QUESTION_STEPS, SURVEY_STEPS, field_rows, sync_card_layouts
from omniquery.omniquery.doctype.omniquery_question.omniquery_question import set_in_use
from omniquery.patches.v1_0 import fill_workspace_titles
from omniquery.tests.test_workspace_access import DUAL, MANAGER, NEWCOMER, RESPONSE, SITE, TwoWorkspaces
from omniquery.tests.utils import delete_test_docs

PROJECT, TEMPLATE, WORKSPACE = "OmniQuery Project", "OmniQuery Template", "OmniQuery Workspace"
QUESTION, OPTION_SET = "OmniQuery Question", "OmniQuery Option Set"
STATUS_FIELDS = {
	PROJECT: "status", TEMPLATE: "status", RESPONSE: "survey_status", "OmniQuery Question": "status",
	"OmniQuery Option Set": "status", "OmniQuery Surveyor": "status", "OmniQuery Supervisor Audit": "audit_verdict",
}
# logs, which only the people who run the site read
PLAIN = {"OmniQuery Sync Audit Log", "OmniQuery Field Error Log"}


class TestCardLayouts(FrappeTestCase):
	def test_every_value_a_card_names_exists(self):
		for doctype, layout in LAYOUTS.items():
			meta = frappe.get_meta(doctype)
			keys = {f["key"] for f in layout.get("formulas", [])}
			shown = {row["fieldname"] for row in field_rows(layout["columns"]) if row.get("fieldname")}
			read = {rule["fieldname"] for rule in layout.get("format_rules", [])}
			grouped = set(filter(None, [layout.get("options", {}).get("group_rows_by")]))
			for fieldname in shown | read | grouped:
				self.assertTrue(fieldname in keys or meta.has_field(fieldname), f"{doctype}: {fieldname}")
			buttons = {f"action:{a['action_label']}" for a in layout.get("actions", [])}
			self.assertLessEqual({rule["target"] for rule in layout.get("format_rules", [])}, shown | buttons | {"card"}, doctype)

	def test_a_button_is_hidden_by_a_rule_not_by_a_field_omnidesk_ignores(self):
		for doctype, layout in LAYOUTS.items():
			for action in layout.get("actions", []):
				ignored = {"hidden_condition", "disabled_condition", "disabled_message", "roles"} & set(action)
				self.assertFalse(ignored, f"{doctype}: {action['action_label']}")

	def test_every_icon_is_one_frappe_has(self):
		"""A name Frappe does not know leaves an empty space, without an error."""
		sprite = Path(frappe.get_app_path("frappe", "public", "icons", "lucide", "icons.svg")).read_text()
		for doctype, layout in LAYOUTS.items():
			named = [layout, *field_rows(layout["columns"]), *layout.get("actions", [])]
			icons = {value for row in named for key, value in row.items() if key in ("icon", "action_icon") and value}
			self.assertTrue(icons)
			for icon in icons:
				self.assertIn(f'id="icon-{icon}"', sprite, f"{doctype}: {icon}")

	def test_every_status_has_a_colour(self):
		for doctype, fieldname in STATUS_FIELDS.items():
			options = set(filter(None, frappe.get_meta(doctype).get_field(fieldname).options.split("\n")))
			coloured = {rule["value"] for rule in LAYOUTS[doctype]["format_rules"] if rule["fieldname"] == fieldname}
			self.assertEqual(options, coloured, doctype)

	def test_every_card_link_filters_on_a_real_field(self):
		slugs = {frappe.scrub(d).replace("_", "-"): d for d in LAYOUTS}
		slugs["omniquery-analytics"] = "OmniQuery Response"  # the Results page takes the answers' own fields
		for doctype, layout in LAYOUTS.items():
			for action in layout.get("actions", []):
				if action["action_type"] != "URL Route":
					continue
				payload = action["action_payload"]
				if one := re.fullmatch(r"/desk/([\w-]+)/\{\w+\}", payload):
					self.assertIn(one[1], {*slugs, "dashboard-view"}, doctype)
					continue  # one record, not a list
				slug, field, more = re.fullmatch(r"/desk/([\w-]+)(?:/new)?\?(\w+)=\{(?:name|review_in)\}((?:&\w+=\w+)*)", payload).groups()
				meta = frappe.get_meta(slugs[slug])
				self.assertEqual(meta.get_field(field).options, doctype)
				for name, value in re.findall(r"&(\w+)=(\w+)", more):
					self.assertIn(value, meta.get_field(name).options.split("\n"), payload)

	def test_every_layout_is_the_way_its_list_opens(self):
		hooks = frappe.get_hooks("omnidesk_card_view", app_name="omniquery")
		self.assertEqual({d: v["default_layout"] for d, v in _flat(hooks).items()}, {d: v["view_name"] for d, v in LAYOUTS.items()})

	def test_every_list_and_form_table_has_a_card(self):
		"""So a new screen cannot come as Frappe's plain table."""
		own = {"module": "OmniQuery", "issingle": 0}
		missing = {d for d in frappe.get_all("DocType", own, pluck="name") if d not in LAYOUTS} - PLAIN
		self.assertEqual(missing, set())

	def test_a_project_shows_one_next_step(self):
		"""Each button is hidden unless it is the step, and every step has its button."""
		facts = {
			"is_open": True, "builds": True, "reviews": True, "reads": True, "surveys": 1, "published": 1,
			"collectors": True, "answers": 5, "waiting": 0, "dashboard": False,
		}
		cases = [
			({"surveys": 0, "answers": 0}, "Add a survey"),
			({"published": 0, "answers": 0}, "Publish a survey"),
			({"collectors": False, "answers": 0}, "Add surveyors"),
			({"answers": 0}, ""),
			({"waiting": 2}, "Review answers"),
			({}, "See results"),
			({"dashboard": True}, "Open dashboard"),
			({"is_open": False, "surveys": 0, "answers": 0}, ""),
			({"is_open": False, "waiting": 2}, "Review answers"),
			# who may not do a step is never sent to it
			({"builds": False, "surveys": 0, "answers": 0}, ""),
			({"builds": False, "reviews": False, "waiting": 2}, "See results"),
			({"builds": False, "reviews": False, "reads": False, "waiting": 2}, ""),
		]
		for change, step in cases:
			self.assertEqual(_next_step(**{**facts, **change}), step, change)

		self.assert_each_step_has_its_button(PROJECT, PROJECT_STEPS, cases)

	def assert_each_step_has_its_button(self, doctype, steps, cases):
		labels = {step["action_label"] for step in steps}
		self.assertEqual(labels, {step for _change, step in cases if step})
		hidden = {
			rule["target"].removeprefix("action:"): rule["value"]
			for rule in LAYOUTS[doctype]["format_rules"] if rule["fieldname"] == "next_step" and rule["operator"] == "Is Not"
		}
		self.assertEqual(hidden, {label: label for label in labels})

	def test_a_question_shows_one_next_step(self):
		ready = {
			"draft": False, "published": True, "choices": True, "missing": False, "writes": True, "publishes": True,
		}
		draft = {"draft": True, "published": False}
		reader = dict.fromkeys(("writes", "publishes"), False)
		cases = [
			({**draft, "choices": False}, "Write the choices"),
			(draft, "Check and publish"),
			({**draft, "publishes": False}, ""),
			({"missing": True}, "Translate"),
			({"missing": True, "writes": False}, ""),
			({}, ""),
			({"published": False, "missing": True}, ""),
			({**draft, "choices": False, **reader}, ""),
			({"missing": True, **reader}, ""),
		]
		for change, step in cases:
			with self.subTest(change):
				self.assertEqual(_question_step(**{**ready, **change}), step)
		self.assert_each_step_has_its_button(QUESTION, QUESTION_STEPS, cases)

	def test_a_survey_shows_one_next_step(self):
		facts = {
			"draft": False, "published": True, "questions": 4, "link": False, "collectors": 1, "answers": 5, "waiting": False,
			"writes": True, "reviews": True, "reads": True, "staffs": True,
			"quiet": False, "collects": True,
		}
		draft, old = {"draft": True, "published": False, "answers": 0}, {"published": False}
		surveyor = dict.fromkeys(("writes", "reviews", "reads", "staffs"), False)
		cases = [
			({**draft, "questions": 0}, "Write questions"),
			(draft, "Check and publish"),
			({"answers": 0, "collectors": 0}, "Add surveyors"),
			({"answers": 0, "collectors": 0, "link": True}, "Copy the link"),
			({"answers": 0}, ""),
			({"answers": 0, "quiet": True}, "Check the team"),
			({"answers": 0, "quiet": True, "link": True}, "Copy the link"),
			({"answers": 0, "quiet": True, "staffs": False}, ""),
			# a surveyor is here to interview; who runs the survey is not sent to do it
			({**surveyor}, "Start an interview"),
			({**surveyor, "collects": False}, ""),
			({**surveyor, **old}, ""),
			({"waiting": True}, "Review answers"),
			({}, "See results"),
			# answers of an old version still need their review, but nobody is sent to use it
			({**old, "waiting": True}, "Review answers"),
			({**old, "answers": 0, "link": True}, ""),
			# who may not do a step is never sent to it
			({**draft, "writes": False}, ""),
			({"answers": 0, "collectors": 0, "staffs": False}, ""),
			({"waiting": True, "reviews": False}, "See results"),
			({"waiting": True, "reviews": False, "reads": False}, ""),
		]
		for change, step in cases:
			self.assertEqual(_survey_step(**{**facts, **change}), step, change)
		self.assert_each_step_has_its_button(TEMPLATE, SURVEY_STEPS, cases)

	def test_a_survey_in_words(self):
		self.assertEqual([_asks(*n) for n in ((0, 2), (1, 1), (12, 1), (12, 3))], [
			"No questions yet", "1 question", "12 questions", "12 questions in 3 sections",
		])
		survey = lambda **of: frappe._dict(of)
		self.assertEqual(_open_to(survey(is_public_citizen_link=1, is_public=1), 2), "Anyone with the link")
		self.assertEqual(_open_to(survey(is_public=1, allowed_users="a@example.com"), 2), "All interviewers")
		self.assertEqual(_open_to(survey(allowed_roles="OmniQuery User"), 2), "Some of the project team")
		self.assertEqual([_open_to(survey(), n) for n in (0, 1, 2)], ["No surveyors yet", "1 surveyor", "2 surveyors"])
		self.assertEqual(_newer(None), "")
		self.assertEqual(_newer(survey(version=3, docstatus=0)), "Version 3 is being prepared")
		self.assertEqual(_newer(survey(version=3, docstatus=1)), "Version 3 came after")

	def test_a_quiet_survey_is_noticed(self):
		self.assertEqual(_first_answer(None), ("Waiting for the first answer", ""))
		self.assertEqual(_first_answer(add_days(now_datetime(), 1 - QUIET)), ("Waiting for the first answer", ""))
		self.assertEqual(_first_answer(add_days(now_datetime(), -QUIET)), (f"No answers in {QUIET} days", "Quiet"))

	def test_time_left_in_words(self):
		today = getdate("2027-03-01")
		day = lambda n: getdate(add_days(today, n))
		cases = [
			(("Active", None, day(60)), ("60 days left", "")),
			(("Active", None, day(SOON)), (f"{SOON} days left", "Soon")),
			(("Active", None, day(1)), ("1 day left", "Soon")),
			(("Active", None, today), ("Ends today", "Soon")),
			(("Active", None, day(-1)), ("1 day late", "Late")),
			(("Active", None, day(-3)), ("3 days late", "Late")),
			(("Active", day(1), day(60)), ("Starts tomorrow", "")),
			(("Active", None, None), ("No end date", "")),
			(("Draft", None, None), ("", "")),
			(("Completed", None, None), ("", "")),
		]
		for given, expected in cases:
			self.assertEqual(_time_left(*given, today), expected, given)
		self.assertEqual(_time_left("Completed", None, day(-3), today)[1], "", "finished work is never late")

	def test_progress_goes_towards_the_target(self):
		self.assertEqual(_project_progress(0, 0, 0, 200), {"progress": "", "totals": "No surveys yet"})
		self.assertEqual(_project_progress(1, 1, 1, 0), {"progress": "", "totals": "1 survey · 1 answer"})
		self.assertEqual(_project_progress(2, 45, 40, 200), {"progress": "20%", "totals": "2 surveys · 40 of 200 answers"})
		self.assertEqual(_project_progress(2, 0, 0, 200)["progress"], "0%")

	def test_a_team_is_named_after_who_runs_it(self):
		member = lambda user, role: frappe._dict(user=user, project_role=role)
		boss, guest = member("Administrator", "Project Manager"), member("Guest", "Project User")
		name = frappe.utils.get_fullname("Administrator")
		self.assertEqual(_people([]), "No team yet")
		self.assertEqual(_people([boss]), name)
		self.assertEqual(_people([guest, boss]), f"{name} and 1 other")
		self.assertEqual(_people([guest, member("x@example.com", "Project User")]), "2 people")

	def test_a_team_is_counted_by_what_each_person_does(self):
		"""A role added to the project form needs its word here, or its people vanish from the card."""
		offered = frappe.get_meta("OmniQuery Project Member").get_field("project_role").options.split("\n")
		self.assertEqual({role for role in offered if role}, set(ROLE_WORDS))
		team = [frappe._dict(project_role=role) for role in ("Project User", "Project Manager", "Project User")]
		self.assertEqual(_team_roles(team), "1 manager · 2 surveyors")
		self.assertEqual(_team_roles([]), "")

	def test_the_objectives_are_shown_as_plain_words(self):
		self.assertEqual(_about("<p>Safe&nbsp;water</p><p>all <b>year</b> &amp; near</p>"), "Safe water all year & near")
		self.assertEqual(_about(None), "")
		long = _about("<p>" + "water " * 60 + "</p>")
		self.assertLessEqual(len(long), ABOUT_LENGTH + 1)
		self.assertTrue(long.endswith("water…"), long)

	def test_places_are_read_however_they_were_typed(self):
		self.assertEqual(_places("Indore\nDewas; Ujjain,"), "Indore, Dewas, Ujjain")
		self.assertEqual(_places("A, B, C, D, E"), "A, B, C and 2 more")
		self.assertEqual(_places(None), "")

	def test_dates_fieldwork_and_dashboard_in_words(self):
		start, end = getdate("2026-10-01"), getdate("2027-02-28")
		self.assertIn(" – ", _dates(start, end))
		self.assertTrue(_dates(start, None).startswith("From "))
		self.assertTrue(_dates(None, end).startswith("Until "))
		self.assertEqual(_dates(None, None), "")
		self.assertEqual(_pace(0, None), "")
		self.assertTrue(_pace(3, now_datetime()).startswith("3 this week, latest "))
		self.assertTrue(_pace(0, add_days(now_datetime(), -20)).startswith("Last answer "))
		self.assertEqual(_shared(False, 0, 0), "", "nothing to share before the first answer")
		self.assertEqual(_shared(False, 0, 4), "No dashboard yet")
		self.assertEqual(_shared(True, 0, 4), "Dashboard shared")
		self.assertEqual(_shared(True, 1, 4), "Dashboard with 1 chart")
		self.assertEqual(_shared(True, 5, 4), "Dashboard with 5 charts")

	def test_a_choice_list_shows_its_first_choices(self):
		self.assertEqual(_choices(["Yes", "No"]), {"choices": "Yes, No"})
		self.assertEqual(_choices(list("abcdefgh")), {"choices": "a, b, c, d, e, f and 2 more"})

	def test_a_person_in_a_team_has_a_name_and_a_role(self):
		"""Every form table of people, so a new one cannot come as a grid of login addresses."""
		tables = frappe.get_all("DocField", {"options": "User", "fieldname": "user", "parent": ["like", "OmniQuery %"]}, pluck="parent")
		teams = [t for t in tables if frappe.get_meta(t).istable]
		self.assertGreaterEqual(len(teams), 2)
		for doctype in teams:
			row = frappe.get_doc({"doctype": doctype, "user": "Administrator", "parenttype": doctype.removesuffix(" Member")})
			self.assertEqual(row.as_dict().full_name, frappe.utils.get_fullname("Administrator"), doctype)
			self.assertFalse(frappe.get_doc({"doctype": doctype}).full_name)
			rows = field_rows(LAYOUTS[doctype]["columns"])
			self.assertEqual(rows[1]["fieldname"], "full_name", doctype)
			self.assertTrue(any((r.get("fieldname") or "").endswith("_role") for r in rows), doctype)

	def test_a_surveys_questions_stand_under_their_sections(self):
		layout = LAYOUTS["OmniQuery Template Question Reference"]
		self.assertEqual(layout["options"]["group_rows_by"], "section_code")
		shown = {row.get("fieldname") for row in field_rows(layout["columns"])}
		self.assertNotIn("section_code", shown, "the heading already names the section")

	def test_a_site_without_omnidesk_is_left_alone(self):
		with patch("frappe.get_installed_apps", return_value=["frappe", "omniquery"]), patch("frappe.new_doc") as new_doc:
			sync_card_layouts()
		new_doc.assert_not_called()

	def test_syncing_twice_keeps_one_layout_each(self):
		if "omnidesk" not in frappe.get_installed_apps():
			self.skipTest("OmniDesk is not installed")
		sync_card_layouts()
		sync_card_layouts()
		for doctype, layout in LAYOUTS.items():
			filters = {"ref_doctype": doctype, "view_name": layout["view_name"], "is_standard": 1}
			self.assertEqual(frappe.db.count("Card View Setup", filters), 1)


def _flat(hooks) -> dict:
	return {d: {k: v[-1] if isinstance(v, list) else v for k, v in row.items()} for d, row in hooks.items()}


class TestCardDetails(TwoWorkspaces):
	def names(self, doctype):
		return {key: self.records[key][doctype] for key in ("A", "B")}

	def test_totals_match_the_lists_the_card_links_to(self):
		self.as_user(MANAGER)
		for doctype, field in ((PROJECT, "project"), (TEMPLATE, "survey_template")):
			name = self.names(doctype)["A"]
			answers = len(frappe.get_list(RESPONSE, filters={field: name, "survey_status": ["!=", "Draft"]}))
			self.assertIn(f"{answers} answer", get_card_details(doctype, [name])[name]["totals"])

	def test_a_project_names_its_workspace_only_for_who_has_several(self):
		project = self.names(PROJECT)["A"]
		title = frappe.db.get_value(WORKSPACE, self.records["A"][WORKSPACE], "workspace_title")
		for user, named in ((MANAGER, False), (DUAL, True)):
			self.as_user(user)
			place = get_card_details(PROJECT, [project])[project]["place"]
			self.assertEqual(title in place, named, user)

	def test_every_value_a_computed_card_names_is_filled(self):
		self.as_user(MANAGER)
		for doctype in (PROJECT, TEMPLATE, QUESTION, OPTION_SET):
			name = self.names(doctype)["A"] if doctype != OPTION_SET else self.choice_list()
			layout = LAYOUTS[doctype]
			filled = set(get_card_details(doctype, [name])[name])
			named = {row["fieldname"] for row in field_rows(layout["columns"]) if row.get("fieldname")}
			named |= {rule["fieldname"] for rule in layout["format_rules"]}
			linked = {key for action in layout["actions"] for key in re.findall(r"[/=]{(\w+)}", action["action_payload"])}
			self.assertLessEqual(linked, filled | {"name"}, "a button's record is on the card's row")
			own = {field.fieldname for field in frappe.get_meta(doctype).fields}
			self.assertEqual({key.removeprefix("formula:") for key in named} - own - filled, set(), doctype)

	def test_long_text_cannot_push_the_other_columns_away(self):
		"""Text people write at any length stops after two lines."""
		for doctype, key in ((PROJECT, "place"), (PROJECT, "about"), (TEMPLATE, "project_title")):
			rows = {row["fieldname"]: row for row in field_rows(LAYOUTS[doctype]["columns"]) if row.get("fieldname")}
			row = rows.get(f"formula:{key}") or rows[key]
			self.assertIn("omnidesk-fx-clamp", row["css_classes"], key)

	def test_a_quick_filter_counts_what_it_shows(self):
		"""An end date that is not set is not "soon", and late projects are."""
		names = self.names(PROJECT)
		frappe.db.set_value(PROJECT, names["A"], {"status": "Active", "end_date": add_days(nowdate(), -2)})
		frappe.db.set_value(PROJECT, names["B"], {"status": "Active", "end_date": None})
		frappe.db.set_value(RESPONSE, {"project": ["in", list(names.values())]}, "survey_status", "Submitted")
		for user, mine in ((MANAGER, {names["A"]}), (SITE, set(names.values()))):
			self.as_user(user)
			offered = {f["label"]: f for f in get_project_filters()}
			for f in offered.values():
				shown = frappe.get_list(PROJECT, filters=f["filters"], pluck="name", limit=0)
				self.assertEqual(len(shown), f["count"], f)
			self.assertLessEqual(mine, set(offered["Needs review"]["filters"]["name"][1]))
			soon = frappe.get_list(PROJECT, filters=offered["Ending soon"]["filters"], pluck="name", limit=0)
			self.assertIn(names["A"], soon)
			self.assertNotIn(names["B"], soon)
		self.as_user(MANAGER)
		waiting = {f["label"]: f for f in get_project_filters()}["Needs review"]["filters"]["name"][1]
		self.assertEqual(waiting, [names["A"]], "another workspace's project is never named")

	def test_a_replaced_version_never_hides_its_answers(self):
		"""The list opens without replaced versions, so the versions after one name what it still has to review."""
		names, response = self.names(TEMPLATE), self.records["A"][RESPONSE]
		frappe.db.set_value(TEMPLATE, names["A"], {"status": "Deprecated", "version": 1})
		frappe.db.set_value(RESPONSE, response, "survey_status", "Submitted")
		later = [names["A"]]
		for version in (2, 3):
			doc = frappe.copy_doc(frappe.get_doc(TEMPLATE, names["A"]))
			doc.update({"name": f"{names['A']}-v{version}", "amended_from": later[-1], "status": "Draft", "version": version})
			doc.db_insert()
			later.append(doc.name)
		self.as_user(MANAGER)
		for name in later[1:]:
			card = get_card_details(TEMPLATE, [name])[name]
			self.assertEqual(
				(card["earlier"], card["review_in"], card["next_step"]), ("1 to review in version 1", names["A"], "Review answers"),
			)
		frappe.db.set_value(RESPONSE, response, "survey_status", "Approved")
		self.assertEqual(get_card_details(TEMPLATE, later[2:])[later[2]]["earlier"], "")

	def test_only_who_can_act_is_called_to(self):
		"""A reader gets the same numbers as a manager, without the badge or the button to review them."""
		name, project = self.names(TEMPLATE)["A"], self.records["A"][PROJECT]
		frappe.db.set_value(RESPONSE, self.records["A"][RESPONSE], "survey_status", "Submitted")
		frappe.db.set_value(TEMPLATE, name, {"status": "Published", "is_public": 1})
		doc = frappe.get_doc(PROJECT, project)
		doc.append("members", {"user": NEWCOMER, "project_role": "Project Viewer"})
		doc.save(ignore_permissions=True)
		for user, state, step in ((MANAGER, "Waiting", "Review answers"), (NEWCOMER, "", "See results")):
			self.as_user(user)
			card = get_card_details(TEMPLATE, [name])[name]
			self.assertEqual((card["to_review"], card["review_state"], card["next_step"]), ("1 to review", state, step), user)
			self.assertEqual(card["can_browse"], "" if step == "Review answers" else "Yes", user)
		# an interviewer sees the answers, and has no page of results to open
		with patch("omniquery.api.card_details._reads", return_value=lambda project: False):
			card = get_card_details(TEMPLATE, [name])[name]
			self.assertEqual((card["can_browse"], card["can_analyse"]), ("Yes", ""))
		# answers to come: the one who reads results is not sent to interview
		self.as_user("Administrator")
		delete_test_docs([("OmniQuery Response", {"survey_template": name})])
		self.as_user(NEWCOMER)
		self.assertEqual(get_card_details(TEMPLATE, [name])[name]["next_step"], "")

	def test_no_answers_is_said_only_to_who_would_see_them(self):
		"""A survey open to all interviewers is listed for people who may not read its answers."""
		names = self.names(TEMPLATE)
		delete_test_docs([("OmniQuery Response", {"survey_template": ["in", list(names.values())]})])
		for name in names.values():
			frappe.db.set_value(
				TEMPLATE, name, {"status": "Published", "is_public": 1, "published_at": add_days(now_datetime(), -QUIET)},
			)
		self.as_user(MANAGER)
		cards = get_card_details(TEMPLATE, [names["A"], names["B"]])
		self.assertEqual((cards[names["A"]]["totals"], cards[names["A"]]["pace_state"]), ("0 answers", "Quiet"))
		self.assertEqual((cards[names["B"]]["totals"], cards[names["B"]]["pace_state"]), ("", ""))
		offered = {f["label"]: f for f in get_survey_filters()}["No answers yet"]["filters"]["name"][1]
		self.assertIn(names["A"], offered)
		self.assertNotIn(names["B"], offered)

	def test_a_surveys_quick_filter_counts_what_it_shows(self):
		names = self.names(TEMPLATE)
		frappe.db.set_value(RESPONSE, {"survey_template": ["in", list(names.values())]}, "survey_status", "Submitted")
		self.as_user(MANAGER)
		offered = {f["label"]: f for f in get_survey_filters()}
		for f in offered.values():
			self.assertEqual(len(frappe.get_list(TEMPLATE, filters=f["filters"], pluck="name", limit=0)), f["count"], f)
		waiting = offered["Needs review"]["filters"]["name"][1]
		self.assertIn(names["A"], waiting)
		self.assertNotIn(names["B"], waiting, "another workspace's survey is never named")

	def choice_list(self):
		return frappe.get_doc({
			"doctype": OPTION_SET, "set_code": "WSACC_LIST", "set_name": "WsAccess list", "scope": "Workspace",
			"workspace": self.records["A"][WORKSPACE], "options": [{"option_code": "y", "label_text": "Yes"}],
		}).insert(ignore_permissions=True).name

	def ask_in(self, key, question):
		"""Puts a library question into a workspace's survey."""
		frappe.get_doc({
			"doctype": "OmniQuery Template Question Reference", "parenttype": TEMPLATE, "parentfield": "questions",
			"parent": self.names(TEMPLATE)[key], "question": question, "label_en": "WsAccess asked",
		}).db_insert()

	def test_a_questions_quick_filter_counts_what_it_shows(self):
		names = self.names(QUESTION)
		self.ask_in("A", names["A"])
		self.as_user(MANAGER)
		offered = {f["label"]: f for f in get_question_filters()}
		for f in offered.values():
			self.assertEqual(len(frappe.get_list(QUESTION, filters=f["filters"], pluck="name", limit=0)), f["count"], f)
		self.assertNotIn(names["A"], offered["Not in a survey"]["filters"]["name"][1])

	def test_a_shared_question_never_tells_of_another_workspaces_survey(self):
		self.ask_in("A", self.platform_question)
		self.ask_in("B", self.platform_question)
		titles = {key: frappe.db.get_value(TEMPLATE, name, "title") for key, name in self.names(TEMPLATE).items()}
		self.as_user(MANAGER)
		card = get_card_details(QUESTION, [self.platform_question])[self.platform_question]
		self.assertEqual(card["surveys"], [self.names(TEMPLATE)["A"]])
		self.assertNotIn(titles["B"], str(card))
		self.assertEqual(card["can_translate"], "", "the platform's own question is not theirs to change")

	def test_a_question_is_taken_out_of_use_only_by_who_runs_its_workspace(self):
		question = self.names(QUESTION)["A"]
		frappe.db.set_value(QUESTION, question, "docstatus", 1)
		self.as_user(NEWCOMER)
		self.assertRaises(frappe.PermissionError, set_in_use, question, False)
		self.as_user(MANAGER)
		self.assertRaises(frappe.PermissionError, set_in_use, self.names(QUESTION)["B"], False)
		for in_use, status in ((False, "Inactive"), (True, "Active")):
			set_in_use(question, in_use)
			self.assertEqual(frappe.db.get_value(QUESTION, question, "status"), status)

	def test_a_workspace_manager_gets_nothing_of_another_workspace(self):
		self.as_user(MANAGER)
		for doctype in (WORKSPACE, PROJECT, TEMPLATE, QUESTION):
			names = self.names(doctype)
			self.assertEqual(set(get_card_details(doctype, list(names.values()))), {names["A"]}, doctype)

	def test_a_client_reads_names_not_ids(self):
		"""A project viewer may open neither the project nor the interviewer, so Frappe shows them IDs."""
		project = frappe.get_doc(PROJECT, self.records["A"][PROJECT])
		project.append("members", {"user": NEWCOMER, "project_role": "Project Viewer"})
		project.save(ignore_permissions=True)
		surveyor = frappe.db.get_value(RESPONSE, self.records["A"][RESPONSE], "surveyor")
		self.as_user(NEWCOMER)
		self.assertFalse(frappe.has_permission(PROJECT, "read"))
		names = self.names(RESPONSE)
		card = get_card_details(RESPONSE, list(names.values()))
		self.assertEqual(set(card), {names["A"]})
		self.assertEqual(card[names["A"]], {
			"project_title": project.project_name,
			"collected_by": frappe.db.get_value("OmniQuery Surveyor", surveyor, "surveyor_name"),
		})
		survey = self.records["A"][TEMPLATE]
		self.assertEqual(get_card_details(TEMPLATE, [survey])[survey]["project_title"], project.project_name)

	def test_a_card_never_shows_a_link_its_reader_may_not_open(self):
		readable = {row.parent for row in frappe.get_all("DocPerm", {"role": "OmniQuery Viewer", "read": 1}, "parent")}
		for doctype in (TEMPLATE, RESPONSE):
			meta = frappe.get_meta(doctype)
			for row in field_rows(LAYOUTS[doctype]["columns"]):
				field = meta.get_field(row.get("fieldname") or "")
				if field and field.fieldtype == "Link":
					self.assertIn(field.options, readable, f"{doctype}: {field.fieldname}")

	def test_review_text_tells_no_answers_from_all_reviewed(self):
		self.assertEqual(_progress([], 0, 0)["to_review"], "")
		self.assertEqual(_progress([], 3, 0)["to_review"], "All reviewed")
		self.assertEqual(_progress([], 3, 2)["to_review"], "2 to review")

	def test_an_answer_card_shows_no_empty_number(self):
		"""An empty number is stored as 0; `answer` leaves it out (test_answer_in_words)."""
		columns = LAYOUTS["OmniQuery Response Item"]["columns"]
		shown = {field for _title, _width, fields in columns for field, _options in fields}
		self.assertIn("answer", shown)
		self.assertNotIn("value_numeric", shown)

	def test_a_workspace_is_never_without_a_title(self):
		workspace = frappe.get_doc(WORKSPACE, self.records["A"][WORKSPACE])
		workspace.workspace_title = ""
		workspace.save(ignore_permissions=True)
		self.assertEqual(workspace.workspace_title, workspace.workspace_name)

		workspace.db_set("workspace_title", None)
		other = self.records["B"][WORKSPACE]
		frappe.db.set_value(WORKSPACE, other, "workspace_title", "Kept")
		fill_workspace_titles.execute()
		self.assertEqual(frappe.db.get_value(WORKSPACE, workspace.name, "workspace_title"), workspace.workspace_name)
		self.assertEqual(frappe.db.get_value(WORKSPACE, other, "workspace_title"), "Kept")

	def test_other_doctypes_and_long_lists_are_refused(self):
		self.assertRaises(frappe.ValidationError, get_card_details, "User", ["Administrator"])
		self.assertRaises(frappe.ValidationError, get_card_details, PROJECT, ["x"] * (MAX_CARDS + 1))
