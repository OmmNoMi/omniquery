"""What a device may put on the server through the sync endpoints, and how often."""

import ast
import base64
import io
import os
import stat
import tempfile
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase
from werkzeug.test import EnvironBuilder
from werkzeug.wrappers import Request

import omniquery
from omniquery.api import sync
from omniquery.api.sync import batch_push, sync_draft, upload_response_audio
from omniquery.tests.utils import delete_test_docs, sync_records_of

AUDIO = b"OggS\x00\x02mockaudio"


class TestSyncIngestionSafety(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		frappe.set_user("Administrator")
		suffix = uuid.uuid4().hex[:6]
		cls.project = frappe.get_doc(
			{"doctype": "OmniQuery Project", "project_name": f"Ingestion {suffix}", "status": "Active", "grantor_organization": "Test Grantor"}
		).insert(ignore_permissions=True)
		cls.template = frappe.get_doc(
			{
				"doctype": "OmniQuery Template",
				"title": f"Ingestion {suffix}",
				"project": cls.project.name,
				"version": 1,
				"is_public_citizen_link": 1,
			}
		).insert(ignore_permissions=True)
		cls.template.submit()
		frappe.db.commit()

	@classmethod
	def tearDownClass(cls):
		frappe.set_user("Administrator")
		names = frappe.get_all("OmniQuery Response", {"survey_template": cls.template.name}, pluck="name")
		delete_test_docs(
			[
				("File", {"attached_to_name": ["in", names or [""]]}),
				*sync_records_of(cls.template.name),
				("OmniQuery Template", {"name": cls.template.name}),
				("OmniQuery Project", {"name": cls.project.name}),
			]
		)
		frappe.db.commit()
		super().tearDownClass()

	def tearDown(self):
		frappe.set_user("Administrator")
		frappe.local.form_dict = frappe._dict()

	def submission(self, **item):
		return {
			"idempotency_key": str(uuid.uuid4()),
			"survey_template": self.template.name,
			"items": [{"question_code": "q1", "question_label": "Name", "value": "Asha", **item}],
		}

	def submit(self, user="Administrator", **item):
		frappe.set_user(user)
		result = batch_push([self.submission(**item)])["results"][0]
		self.assertEqual(result["status"], "SUCCESS", result)
		return result["doc_name"]

	def upload(self, response, filename="part.webm"):
		frappe.local.form_dict = frappe._dict(file_base64=base64.b64encode(AUDIO).decode())
		return upload_response_audio(response_name=response, filename=filename)

	def test_the_uploaded_files_own_name_is_checked(self):
		response = self.submit()
		request = Request(EnvironBuilder(method="POST", data={"file": (io.BytesIO(AUDIO), "page.html")}).get_environ())
		with (
			patch.object(frappe.local, "request", request, create=True),
			patch.object(frappe.local, "request_ip", "203.0.113.8", create=True),
		):
			with self.assertRaises(frappe.ValidationError):
				upload_response_audio(response_name=response)
		self.assertFalse(frappe.db.exists("File", {"attached_to_name": response}))

	def test_a_guest_adds_audio_only_to_a_guests_interview(self):
		staff_response = self.submit()
		guest_response = self.submit("Guest")
		with self.assertRaises(frappe.PermissionError):
			self.upload(staff_response)
		self.assertEqual(self.upload(guest_response)["status"], "SUCCESS")

	def test_item_codes_and_labels_are_stripped_like_answers(self):
		dirty = "<img src=x onerror=alert(1)>Name"
		submitted = self.submit(question_code=dirty, question_label=dirty)
		draft = sync_draft({"draft": self.submission(question_code=dirty, question_label=dirty)})["doc_name"]
		for name in (submitted, draft):
			item = frappe.get_doc("OmniQuery Response", name).items[0]
			self.assertEqual((item.question_code, item.question_label), ("Name", "Name"))

	def test_a_device_cannot_name_a_file_as_an_attachment(self):
		"""The payload keeps what was sent; the Attach field takes no client-chosen address."""
		url = "/private/files/other.pdf"
		draft = sync_draft({"draft": self.submission(attachment_file=url)})["doc_name"]
		for name in (self.submit(attachment_file=url), draft):
			response = frappe.get_doc("OmniQuery Response", name)
			self.assertFalse(response.items[0].attachment_file)
			self.assertIn(url, response.response_payload)

	def test_quality_signals_do_not_commit_inside_the_savepoint(self):
		response = frappe.get_doc("OmniQuery Response", self.submit())
		with patch.object(frappe.db, "commit") as commit:
			sync.process_automated_audit(response, {})
		commit.assert_not_called()

	def test_the_payload_log_is_owner_only_and_bounded(self):
		with tempfile.TemporaryDirectory() as folder, patch.object(frappe, "get_site_path", return_value=folder):
			with patch.object(sync, "PAYLOAD_LOG_MAX_BYTES", 2000), patch.object(sync, "PAYLOAD_LOG_BACKUPS", 2):
				for number in range(40):
					sync.log_raw_ingestion_dump("test", {"number": number, "text": "x" * 200})
			files = sorted(os.listdir(folder))
			self.assertEqual(len(files), 3, files)
			for file in files:
				path = os.path.join(folder, file)
				self.assertLessEqual(os.path.getsize(path), 2000)
				self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600, file)
			newest = Path(folder, "omniquery_payloads_dump.jsonl").read_text()
			self.assertIn("39", frappe.parse_json(newest.splitlines()[-1])["payload"])


class TestGuestEndpointLimits(FrappeTestCase):
	def test_every_guest_endpoint_has_an_hourly_limit(self):
		unlimited, seen = [], 0
		for path in Path(omniquery.__file__).parent.rglob("*.py"):
			for node in ast.walk(ast.parse(path.read_text())):
				if not isinstance(node, ast.FunctionDef):
					continue
				decorators = [ast.unparse(d) for d in node.decorator_list]
				if any("allow_guest=True" in d for d in decorators):
					seen += 1
					if not any(d.startswith("hourly_limit(") for d in decorators):
						unlimited.append(f"{path.name}: {node.name}")
		self.assertGreater(seen, 0)
		self.assertEqual(unlimited, [])

	def test_the_limit_counts_each_user_apart(self):
		from omniquery.api.limits import hourly_limit

		def endpoint():
			return "ok"

		endpoint.__qualname__ = f"endpoint_{uuid.uuid4().hex}"
		limited = hourly_limit(2)(endpoint)
		self.addCleanup(frappe.set_user, "Administrator")
		with (
			patch.object(frappe.local, "request", SimpleNamespace(method="POST"), create=True),
			patch.object(frappe.local, "request_ip", "203.0.113.7", create=True),
		):
			frappe.set_user("Guest")
			self.assertEqual([limited(), limited()], ["ok", "ok"])
			with self.assertRaises(frappe.RateLimitExceededError):
				limited()
			frappe.set_user("Administrator")
			self.assertEqual(limited(), "ok")
