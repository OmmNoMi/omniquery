import json
import os
import re
import stat
import tempfile
from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase
from frappe.utils import add_days, now_datetime

import omniquery
from omniquery.api import sync
from omniquery.patches.v1_0 import settings_that_work
from omniquery.site_settings import SETTINGS, field_app_settings, save_missing_settings, site_settings

LAYOUT = {"Tab Break", "Section Break", "Column Break"}


class TestSiteSettings(FrappeTestCase):
	def fields(self):
		return [df for df in frappe.get_meta(SETTINGS).get("fields") if df.fieldtype not in LAYOUT]

	def test_every_setting_is_read_by_the_app(self):
		"""Six settings were once shown and never read. Each must be used outside its own doctype."""
		root = Path(omniquery.__file__).parent
		code = "".join(
			path.read_text()
			for path in root.rglob("*.py")
			if not {"doctype", "tests", "patches"} & set(path.relative_to(root).parts)
		)
		unread = [df.fieldname for df in self.fields() if not re.search(rf"\b{df.fieldname}\b", code)]
		self.assertEqual(unread, [])

	def test_every_setting_has_a_default_and_a_label(self):
		self.assertEqual([df.fieldname for df in self.fields() if df.default is None or not df.label], [])

	def test_every_choice_reaches_the_field_app(self):
		"""A choice added to a list, with no value for the app, would silently do nothing."""
		for fieldname, key in (
			("default_text_size", "text_size"),
			("default_theme", "theme"),
			("audio_quality", "recording_bits_per_second"),
			("audio_format", "recording_format"),
		):
			options = frappe.get_meta(SETTINGS).get_field(fieldname).options.split("\n")
			sent = set()
			for option in options:
				frappe.db.set_single_value(SETTINGS, fieldname, option)
				sent.add(field_app_settings().get(key))
			self.assertNotIn(None, sent, fieldname)
			self.assertEqual(len(sent), len(options), fieldname)

	def test_missing_settings_are_saved_with_their_defaults_and_saved_ones_kept(self):
		frappe.db.delete("Singles", {"doctype": SETTINGS})
		frappe.db.set_single_value(SETTINGS, "check_speed", 0)
		save_missing_settings()
		saved = frappe.db.get_singles_dict(SETTINGS)
		self.assertEqual(str(saved.check_speed), "0")
		for df in self.fields():
			if df.fieldname != "check_speed":
				self.assertEqual(str(saved.get(df.fieldname)), str(df.default), df.fieldname)

	def test_a_saved_zero_is_honoured(self):
		frappe.db.set_single_value(SETTINGS, {"gps_reuse_seconds": 0, "enable_continuous_audio": 0})
		settings = field_app_settings()
		self.assertEqual((settings["gps_reuse_seconds"], settings["allow_recording"]), (0, 0))

	def test_a_setting_cleared_on_purpose_stays_empty(self):
		frappe.db.set_single_value(SETTINGS, "default_app_language", "")
		self.assertFalse(site_settings().default_app_language)
		self.assertNotIn("app_language", field_app_settings())

	def test_the_update_changes_nothing_on_a_site_in_use(self):
		frappe.db.set_single_value(SETTINGS, {"dr_retention_days": 90, "max_audio_duration_mins": 60, "auto_backup_on_submission": 0})
		settings_that_work.execute()
		settings = site_settings()
		self.assertEqual((settings.dr_retention_days, settings.max_audio_duration_mins), (0, 0))
		self.assertEqual((settings.auto_backup_on_submission, settings.enable_continuous_audio), (1, 1))

	def test_a_value_out_of_range_or_an_untranslated_language_is_refused(self):
		save_missing_settings()
		for field, value in (("gps_wait_seconds", 4), ("gps_wait_seconds", 121), ("gps_reuse_seconds", 3601),
			("max_audio_duration_mins", 1441), ("default_app_language", "fr"), ("dr_retention_days", -1)):
			doc = frappe.get_doc(SETTINGS)
			doc.set(field, value)
			with self.assertRaises(frappe.ValidationError, msg=f"{field}={value}"):
				doc.save()
		doc = frappe.get_doc(SETTINGS)
		doc.update({"gps_wait_seconds": 5, "gps_reuse_seconds": 0, "max_audio_duration_mins": 0, "default_app_language": "en"})
		doc.save()


class TestSafetyCopies(FrappeTestCase):
	def setUp(self):
		folder = tempfile.TemporaryDirectory()
		self.addCleanup(folder.cleanup)
		self.logs = Path(folder.name)
		site_path = patch.object(frappe, "get_site_path", return_value=folder.name)
		site_path.start()
		self.addCleanup(site_path.stop)
		self.settings(auto_backup_on_submission=1, dr_retention_days=30)

	def settings(self, **values):
		frappe.db.set_single_value(SETTINGS, values)

	def write(self, name, *ages):
		lines = [json.dumps({"timestamp": str(add_days(now_datetime(), -age)), "payload": age}) for age in ages]
		(self.logs / name).write_text("\n".join(lines) + "\n")

	def kept(self):
		return {
			path.name: [json.loads(line)["payload"] for line in path.read_text().splitlines()]
			for path in self.logs.iterdir()
		}

	def test_no_copy_is_kept_when_turned_off(self):
		self.settings(auto_backup_on_submission=0)
		sync.log_raw_ingestion_dump("test", {"a": 1})
		self.assertEqual(os.listdir(self.logs), [])

	def test_copies_past_their_age_go_and_the_rest_stay(self):
		self.write(f"{sync.PAYLOAD_LOG}.2", 60, 50)
		self.write(f"{sync.PAYLOAD_LOG}.1", 40, 31, 29)
		self.write(sync.PAYLOAD_LOG, 10, 0)
		self.write("another.log", 90)
		sync.delete_old_payloads()
		self.assertEqual(
			self.kept(), {f"{sync.PAYLOAD_LOG}.1": [29], sync.PAYLOAD_LOG: [10, 0], "another.log": [90]}
		)
		mode = stat.S_IMODE(os.stat(self.logs / f"{sync.PAYLOAD_LOG}.1").st_mode)
		self.assertEqual(mode, 0o600)

	def test_zero_days_keeps_every_copy(self):
		self.settings(dr_retention_days=0)
		self.write(sync.PAYLOAD_LOG, 4000)
		sync.delete_old_payloads()
		self.assertEqual(self.kept(), {sync.PAYLOAD_LOG: [4000]})

	def test_old_copies_are_deleted_every_day(self):
		self.assertIn("omniquery.api.sync.delete_old_payloads", frappe.get_hooks("scheduler_events", app_name="omniquery")["daily_long"])
