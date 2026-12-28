import json
import os
import re
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase

from omniquery.api.survey import get_service_worker

PUBLIC = frappe.get_app_path("omniquery", "public")


class TestServiceWorker(IntegrationTestCase):
	def served(self):
		get_service_worker()
		self.addCleanup(frappe.local.response_headers.pop, "Service-Worker-Allowed", None)
		return frappe.response["filecontent"].decode()

	def test_it_names_the_files_the_built_page_loads(self):
		with open(frappe.get_app_path("omniquery", "www", "omniquery.html"), encoding="utf-8") as f:
			loads = set(re.findall(r'(?:src|href)="(/assets/omniquery/frontend/assets/[^"]+)"', f.read()))
		self.assertEqual({os.path.splitext(path)[1] for path in loads}, {".js", ".css"})
		named = set(json.loads(re.search(r"const BUILT_FILES = (\[.*\]);", self.served()).group(1)))
		self.assertLessEqual(loads, named)
		for path in named:
			self.assertTrue(os.path.exists(os.path.join(PUBLIC, path.removeprefix("/assets/omniquery/"))), path)

	def test_a_new_build_is_a_new_cache(self):
		def cache_with(files):
			with patch("omniquery.api.survey.os.listdir", return_value=files):
				return re.search(r"const CACHE_NAME = '([^']+)'", self.served()).group(1)

		self.assertEqual(cache_with(["index-A.js"]), cache_with(["index-A.js"]))
		self.assertNotEqual(cache_with(["index-A.js"]), cache_with(["index-B.js"]))
		self.assertNotIn("omniquery-cache-dev", self.served())

	def test_it_may_answer_for_the_whole_site(self):
		self.served()
		self.assertEqual(frappe.local.response_headers["Service-Worker-Allowed"], "/")
