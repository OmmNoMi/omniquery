"""What a workspace decides for itself, and that it stays inside that workspace and the platform's rules."""

import re
from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.modules.import_file import import_doc

import omniquery
from omniquery.api.survey import get_bootstrap_data, get_schema
from omniquery.api.sync import quality_signals
from omniquery.site_settings import QUALITY_LIMITS, SETTINGS, quality_limits
from omniquery.tests.test_workspace_access import ADMIN, FIELD_A, MANAGER, RESPONSE, TwoWorkspaces

WORKSPACE = "OmniQuery Workspace"
LAYOUT = {"Tab Break", "Section Break", "Column Break"}


class TestWorkspaceSettings(TwoWorkspaces):
	def workspace(self, key):
		return self.records[key][WORKSPACE]

	def set(self, key, **values):
		frappe.db.set_value(WORKSPACE, self.workspace(key), values)

	def settings_fields(self):
		fields = frappe.get_meta(WORKSPACE).get("fields")
		start = next(i for i, df in enumerate(fields) if df.fieldname == "settings_tab")
		return [df for df in fields[start:] if df.fieldtype not in LAYOUT]

	def test_every_setting_is_read_and_the_workspace_admin_may_change_it(self):
		root = Path(omniquery.__file__).parent
		code = "".join((root / path).read_text() for path in ("site_settings.py", "api/survey.py"))
		fields = self.settings_fields()
		self.assertTrue(fields)
		self.assertEqual([df.fieldname for df in fields if not re.search(rf"\b{df.fieldname}\b", code)], [])
		self.assertEqual([df.fieldname for df in fields if df.permlevel], [])

	def test_the_workspaces_limits_are_the_platforms_fields(self):
		"""One name in both places, so a limit added to the platform is not forgotten here."""
		platform = frappe.get_meta(SETTINGS)
		for field in QUALITY_LIMITS:
			own, theirs = frappe.get_meta(WORKSPACE).get_field(field), platform.get_field(field)
			self.assertEqual((own.fieldtype, own.label, own.default), (theirs.fieldtype, theirs.label, theirs.default), field)

	def test_own_limits_count_only_when_chosen_and_only_there(self):
		frappe.db.set_single_value(SETTINGS, {"check_speed": 1, "speed_threshold_sec_per_question": 3})
		self.set("A", speed_threshold_sec_per_question=20, check_distance=0)
		self.assertEqual(quality_limits(self.workspace("A")), quality_limits())
		self.set("A", own_quality_checks=1)
		own = quality_limits(self.workspace("A"))
		self.assertEqual((own.speed_threshold_sec_per_question, own.check_distance), (20, 0))
		self.assertEqual(quality_limits(self.workspace("B")), quality_limits())

	def test_an_interview_is_checked_against_its_own_workspace(self):
		frappe.db.set_single_value(SETTINGS, {"check_speed": 1, "speed_threshold_sec_per_question": 3, "min_questions_for_speed_check": 1})
		self.set("A", own_quality_checks=1, check_speed=1, speed_threshold_sec_per_question=100, min_questions_for_speed_check=1)
		flagged = {}
		for key in ("A", "B"):
			doc = frappe.get_doc(RESPONSE, self.records[key][RESPONSE])
			doc.set("items", [{"question_code": "Q", "question_label": "Q", "value": "1"}])
			flagged[key] = quality_signals(doc, {"time_spent_seconds": 50})["is_outlier_flagged"]
		self.assertEqual(flagged, {"A": 1, "B": 0})

	def test_recording_rules_travel_with_the_survey(self):
		self.set("A", allow_recording=0, max_audio_duration_mins=20)
		template = self.records["A"]["OmniQuery Template"]
		self.as_user(FIELD_A)
		listed = {t["name"]: t["schema"] for t in get_bootstrap_data()["templates"]}
		for schema in (listed[template], get_schema(template)["schema"]):
			self.assertEqual(schema["recording"], {"allowed": 0, "minutes": 20})

	def test_a_survey_without_a_workspace_has_no_rules_of_its_own(self):
		with patch("omniquery.api.survey.template_workspace", return_value=None):
			self.assertEqual(get_schema(self.records["A"]["OmniQuery Template"])["schema"]["recording"], {})

	def test_only_the_workspace_admin_changes_them_and_only_at_home(self):
		self.as_user(ADMIN)
		doc = frappe.get_doc(WORKSPACE, self.workspace("A"))
		doc.update({"allow_recording": 0, "own_quality_checks": 1, "check_speed": 0, "support_email": "help@example.org"})
		doc.save()
		saved = frappe.db.get_value(WORKSPACE, doc.name, ["allow_recording", "own_quality_checks", "check_speed", "support_email"])
		self.assertEqual(saved, (0, 1, 0, "help@example.org"))
		for user, key in ((ADMIN, "B"), (MANAGER, "A")):
			self.as_user(user)
			doc = frappe.get_doc(WORKSPACE, self.workspace(key))
			doc.allow_recording = 0
			self.assertRaises(frappe.PermissionError, doc.save)

	def test_a_new_workspace_records_and_follows_the_platform(self):
		doc = frappe.new_doc(WORKSPACE)
		self.assertEqual((doc.allow_recording, doc.max_audio_duration_mins, doc.own_quality_checks), (1, 0, 0))

	def test_the_form_knows_the_platforms_rules(self):
		frappe.db.set_single_value(SETTINGS, {"enable_continuous_audio": 0, "max_audio_duration_mins": 45})
		doc = frappe.get_doc(WORKSPACE, self.workspace("A"))
		doc.run_method("onload")
		self.assertEqual(doc.get_onload("platform"), {"allow_recording": 0, "recording_minutes": 45, "quality_limits": quality_limits()})

	def test_a_recording_longer_than_a_day_is_refused(self):
		doc = frappe.get_doc(WORKSPACE, self.workspace("A"))
		doc.max_audio_duration_mins = 1441
		self.assertRaises(frappe.ValidationError, doc.save)

	def test_an_update_keeps_the_sites_copy_of_a_shipped_workspace(self):
		"""Migrate deletes a workspace the app ships and creates it again from its file."""
		name = self.workspace("A")
		self.set("A", max_audio_duration_mins=20, workspace_title="Changed here")
		before = frappe.get_doc(WORKSPACE, name)
		import_doc(
			{"doctype": WORKSPACE, "name": name, "workspace_name": before.workspace_name, "workspace_title": "Shipped"},
			data_import=True,
		)
		after = frappe.get_doc(WORKSPACE, name)
		self.assertEqual((after.max_audio_duration_mins, after.allow_recording), (20, 1))
		self.assertEqual(after.workspace_title, "Changed here")
		members = [[(m.user, m.workspace_role) for m in doc.members] for doc in (before, after)]
		self.assertTrue(members[0])
		self.assertEqual(*members)

	def test_a_shipped_workspace_starts_with_the_usual_settings(self):
		"""An import skips the fields' defaults, so a switch that starts on would arrive off."""
		for shipped in frappe.get_file_json(frappe.get_app_path("omniquery", "fixtures", "0_omniquery_workspace.json")):
			for df in self.settings_fields():
				if df.fieldname not in QUALITY_LIMITS:
					self.assertEqual(str(shipped.get(df.fieldname) or 0), str(df.default or 0), df.fieldname)
