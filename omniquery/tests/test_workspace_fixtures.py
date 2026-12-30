# Copyright (c) 2026, OmmNoMi Automation LLP and contributors
# For license information, please see license.txt

import json
from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase


class TestWorkspaceFixtures(FrappeTestCase):
	def test_workspace_omniquery_exists_and_configured(self):
		self.assertTrue(frappe.db.exists("Workspace", "OmniQuery"))
		ws = frappe.get_doc("Workspace", "OmniQuery")
		self.assertEqual(ws.public, 1)
		self.assertEqual(ws.module, "OmniQuery")

	def test_workspace_sidebar_structure_and_grouping(self):
		# a module Sidebar shipped as omniquery/sidebar/omniquery; Workspace Sidebar is Frappe's inert archive
		sidebar = frappe.get_doc("Sidebar", "OmniQuery")
		self.assertEqual(sidebar.standard, 1)
		groups, group = {}, None
		for item in sidebar.items:
			if item.type == "Section Break":
				group = item.label
			groups.setdefault(group, [])
			if item.type == "Link":
				groups[group].append(item.label)
				# a row not marked as a child is drawn outside its group
				self.assertEqual(bool(item.child), group is not None, item.label)
		# a project's own order: plan it, collect answers, read them; the rest is upkeep
		self.assertEqual(
			groups,
			{
				None: ["Home"],
				"Plan": ["Projects", "Surveys", "Questions", "Choice Lists"],
				"Collect": ["Collect Answers", "Surveyors", "Respondents"],
				"Analyse": ["Answers", "Reviews", "Results", "Dashboards"],
				"Manage": ["Workspaces", "App Errors", "Sync History", "Settings"],
			},
		)

	def test_every_sidebar_row_has_an_icon_of_its_own(self):
		sidebar = frappe.get_doc("Sidebar", "OmniQuery")
		sprite = Path(frappe.get_app_path("frappe", "public", "icons", "lucide", "icons.svg")).read_text()
		icons = [item.icon for item in sidebar.items if item.type == "Link"]
		self.assertEqual(len(icons), len(set(icons)), "two rows share an icon")
		for item in sidebar.items:
			self.assertFalse(item.label.startswith("OmniQuery"), item.label)
			if item.type == "Link":
				self.assertIn(f'id="icon-{item.icon}"', sprite, item.label)
			else:
				# an indented group hides its rows' icons and gets Frappe's plain list icon itself
				self.assertFalse(item.indent, item.label)

	def test_desktop_icon_links_to_workspace_sidebar(self):
		self.assertTrue(frappe.db.exists("Desktop Icon", "OmniQuery Office"))
		icon = frappe.get_doc("Desktop Icon", "OmniQuery Office")
		self.assertEqual(icon.link_type, "Workspace Sidebar")
		self.assertEqual(icon.link_to, "OmniQuery")

	def test_after_migrate_recreates_the_icon_without_the_sidebar_archive(self):
		# Production on 2026-10-08: the icon was gone and after_migrate failed every migrate. The
		# icon's link_to points at the retired Workspace Sidebar archive, which a fresh site lacks.
		from omniquery import install

		real_exists = frappe.db.exists

		def exists_without_archive(doctype, *args, **kwargs):
			return None if doctype == "Workspace Sidebar" else real_exists(doctype, *args, **kwargs)

		# in developer mode, deleting and re-inserting a standard icon deletes and rewrites its shipped JSON file
		with patch.dict(frappe.conf, {"developer_mode": 0}):
			frappe.delete_doc("Desktop Icon", "OmniQuery Office", force=True, ignore_permissions=True)
			with patch.object(frappe.db, "exists", exists_without_archive):
				install.after_migrate()

		self.assertTrue(frappe.db.exists("Desktop Icon", "OmniQuery Office"))

	def test_manager_workspace_has_number_cards_and_review_shortcut(self):
		# Issue #60: Workspace must have Number Cards ("Awaiting review", "Flagged", "Collected today")
		# and a "To review" shortcut filtered to workflow_state = Submitted
		ws = frappe.get_doc("Workspace", "OmniQuery")
		card_names = [getattr(c, "number_card_name", None) or (c.get("number_card_name") if isinstance(c, dict) else str(c)) for c in (ws.number_cards or [])]
		self.assertTrue(any("Awaiting" in str(name) for name in card_names), f"Missing Awaiting Review card in {card_names}")
		self.assertTrue(any("Flagged" in str(name) for name in card_names), f"Missing Flagged card in {card_names}")
		self.assertTrue(any("Collected" in str(name) for name in card_names), f"Missing Collected Today card in {card_names}")

		to_review_shortcuts = [
			s for s in (ws.shortcuts or [])
			if (getattr(s, "label", None) or (s.get("label") if isinstance(s, dict) else "")) == "To Review"
		]
		self.assertTrue(len(to_review_shortcuts) > 0, "Missing 'To Review' shortcut in Workspace")
		sc = to_review_shortcuts[0]
		link_to = getattr(sc, "link_to", None) or (sc.get("link_to") if isinstance(sc, dict) else None)
		doc_view = getattr(sc, "doc_view", None) or (sc.get("doc_view") if isinstance(sc, dict) else None)
		stats_filter = getattr(sc, "stats_filter", None) or (sc.get("stats_filter") if isinstance(sc, dict) else None)

		self.assertEqual(link_to, "OmniQuery Response")
		self.assertEqual(doc_view, "List")
		self.assertIn("Submitted", str(stats_filter))

	def test_home_starts_with_the_first_steps(self):
		home = frappe.get_doc("Workspace", "OmniQuery")
		self.assertEqual(json.loads(home.content)[0]["type"], "custom_block")
		block = frappe.get_doc("Custom HTML Block", home.custom_blocks[0].custom_block_name)
		self.assertFalse(block.private)

	def test_every_record_has_a_name_people_know(self):
		"""Titles, buttons and links say "Survey", not "OmniQuery Template". A new doctype needs its own line."""
		names = frappe.translate.get_all_translations("en")
		doctypes = frappe.get_all("DocType", {"module": "OmniQuery", "issingle": 0}, pluck="name")
		missing = [name for name in doctypes if names.get(name, name).startswith("OmniQuery")]
		self.assertEqual(missing, [])
