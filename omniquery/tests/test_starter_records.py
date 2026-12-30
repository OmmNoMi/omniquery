"""An update must not touch the records a site works on (#139)."""

import os
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from frappe.utils.fixtures import sync_fixtures

from omniquery import install

# what an update may load again over the site's copy: the app's own lists and blocks
APP_OWNED = {"OmniQuery Option Set", "Custom HTML Block"}


def records(folder):
	path = frappe.get_app_path("omniquery", folder)
	return [doc for name in sorted(os.listdir(path)) for doc in frappe.get_file_json(os.path.join(path, name))]


class TestStarterRecords(IntegrationTestCase):
	def test_an_update_loads_only_what_the_app_owns(self):
		"""Frappe deletes a fixture's record and creates it again on every migrate."""
		self.assertLessEqual({doc["doctype"] for doc in records("fixtures")}, APP_OWNED)
		exported = {f["doctype"] if isinstance(f, dict) else f for f in frappe.get_hooks("fixtures", app_name="omniquery")}
		self.assertLessEqual(exported, APP_OWNED)

	def test_the_sites_own_copies_stay_as_they_are(self):
		install.add_starter_records()
		names = [(doc["doctype"], doc["name"]) for doc in records("starter")]
		before = [frappe.get_doc(*name).as_dict() for name in names]
		sync_fixtures("omniquery")
		install.add_starter_records()
		self.assertEqual([frappe.get_doc(*name).as_dict() for name in names], before)

	def test_a_new_site_gets_the_workspace_then_the_project_then_the_survey(self):
		with patch.object(install, "import_doc") as load, patch.object(frappe.db, "exists", return_value=None):
			install.add_starter_records()
		self.assertEqual(
			[call.args[0]["doctype"] for call in load.call_args_list],
			["OmniQuery Workspace", "OmniQuery Project", "OmniQuery Template"],
		)

	def test_only_a_new_site_gets_them(self):
		"""A survey someone deleted stays deleted after an update."""
		with patch.object(install, "add_starter_records") as add, patch.object(install, "after_migrate"):
			install.after_install()
			add.assert_called_once()
		with patch.object(install, "add_starter_records") as add:
			install.after_migrate()
			add.assert_not_called()
