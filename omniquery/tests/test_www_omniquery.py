import re
import unittest
from pathlib import Path

import frappe

from omniquery.tests.test_portal_page_boot import booted
from omniquery.www.omniquery import get_context

SHELL = Path(frappe.get_app_path("omniquery")) / "www" / "omniquery.html"


class TestOmniQueryShell(unittest.TestCase):
	def setUp(self):
		self._lang = frappe.local.lang
		frappe.set_user("Administrator")

	def tearDown(self):
		frappe.local.lang = self._lang

	def render(self, lang):
		frappe.local.lang = lang
		return frappe.render_template("omniquery/www/omniquery.html", get_context(frappe._dict()))

	def test_html_lang_and_dir_follow_the_frappe_language(self):
		for lang, direction in (("hi", "ltr"), ("en", "ltr"), ("ar", "rtl")):
			html_tag = re.search(r"<html[^>]*>", self.render(lang)).group(0)
			self.assertEqual(html_tag, f'<html lang="{lang}" dir="{direction}" data-scroll-changes-numbers="no">')

	def test_saved_theme_is_applied_before_the_body_paints(self):
		html = self.render("en")
		self.assertLess(html.index('localStorage.getItem("omniquery_theme")'), html.index("<body"))
		self.assertIn("root.dataset.theme", html.split("<body", 1)[0])

	def test_body_has_a_dark_background(self):
		body_tag = re.search(r"<body[^>]*>", self.render("en")).group(0)
		self.assertIn("dark:bg-slate-950", body_tag)

	def test_something_shows_and_is_announced_before_the_bundle_boots(self):
		app = re.search(r'<div id="app">(.*?)</div>', self.render("en"), re.S)
		self.assertIsNotNone(app, "#app must hold a loading placeholder until Vue mounts")
		self.assertIn('role="status"', app.group(1))
		self.assertIn("Loading OmniQuery", app.group(1))

	def test_shell_stays_thin(self):
		# by what it holds, not its line count, as frontend/test/guards/thin_shell.test.js does (#45, #49):
		# a needed <meta> or <link> must not fail it
		source = SHELL.read_text(encoding="utf-8")
		self.assertNotIn("<style", source, "styles belong in frontend/src/styles")
		self.assertNotIn(' style="', source, "styles belong in frontend/src/styles")
		self.assertNotIn("serviceWorker", source, "the service worker is registered from frontend/src/main.js")

	def test_page_brings_every_app_language_whatever_the_account_is_set_to(self):
		for lang in ("en", "hi", "mr"):
			with self.subTest(lang):
				html = self.render(lang)
				codes = [language["code"] for language in booted(html, "window.frappe.app_languages")]
				self.assertEqual(codes[0], "en")
				self.assertIn("hi", codes)
				source = "window.__messages" if lang == "hi" else "window.frappe.messages"
				messages = booted(html, source)
				self.assertEqual((messages if lang == "hi" else messages["hi"])["Choose {0}"], "{0} चुनें")

	def test_wording_with_a_context_is_not_on_the_page(self):
		def record(source, context=None):
			doc = frappe.get_doc(
				{
					"doctype": "Translation",
					"language": "hi",
					"source_text": source,
					"translated_text": f"{source} (hi)",
					"context": context,
				}
			).insert(ignore_permissions=True)
			self.addCleanup(self.remove, doc.name)

		record("_test site wording")
		record("_test wording of one place", "OmniQuery Template Question:_test:label")
		for lang in ("en", "hi"):
			with self.subTest(lang):
				html = self.render(lang)
				self.assertNotIn("_test wording of one place", html)
				messages = booted(html, "window.__messages" if lang == "hi" else "window.frappe.messages")
				self.assertEqual((messages if lang == "hi" else messages["hi"])["_test site wording"], "_test site wording (hi)")

	@staticmethod
	def remove(name):
		frappe.set_user("Administrator")
		frappe.delete_doc("Translation", name, force=True, ignore_permissions=True)
		frappe.db.commit()  # rendering the page commits, so commit the cleanup too
