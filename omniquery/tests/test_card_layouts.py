"""OmniDesk cards for OmniQuery's lists, and the totals they show. OmniQuery works without OmniDesk."""

import re
from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase

from omniquery.api.card_details import MAX_CARDS, _choices, _progress, get_card_details
from omniquery.card_layouts import LAYOUTS, field_rows, sync_card_layouts
from omniquery.patches.v1_0 import fill_workspace_titles
from omniquery.tests.test_workspace_access import MANAGER, NEWCOMER, RESPONSE, TwoWorkspaces

PROJECT, TEMPLATE, WORKSPACE = "OmniQuery Project", "OmniQuery Template", "OmniQuery Workspace"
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
			self.assertLessEqual({rule["target"] for rule in layout.get("format_rules", [])}, shown | buttons, doctype)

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
				slug, field = re.fullmatch(r"/desk/([\w-]+)\?(\w+)=\{name\}", action["action_payload"]).groups()
				self.assertEqual(frappe.get_meta(slugs[slug]).get_field(field).options, doctype)

	def test_every_layout_is_the_way_its_list_opens(self):
		hooks = frappe.get_hooks("omnidesk_card_view", app_name="omniquery")
		self.assertEqual({d: v["default_layout"] for d, v in _flat(hooks).items()}, {d: v["view_name"] for d, v in LAYOUTS.items()})

	def test_every_list_and_form_table_has_a_card(self):
		"""So a new screen cannot come as Frappe's plain table."""
		own = {"module": "OmniQuery", "issingle": 0}
		missing = {d for d in frappe.get_all("DocType", own, pluck="name") if d not in LAYOUTS} - PLAIN
		self.assertEqual(missing, set())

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

	def test_a_workspace_manager_gets_nothing_of_another_workspace(self):
		self.as_user(MANAGER)
		for doctype in (WORKSPACE, PROJECT, TEMPLATE):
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
