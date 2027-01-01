"""The photos and signatures an interview's answers name (omniquery.api.sync.upload_answer_file)."""

import base64
import io
import uuid

import frappe
from frappe.tests.utils import FrappeTestCase
from PIL import Image

from omniquery.api.export import _answer
from omniquery.api.sync import batch_push, sync_draft, upload_answer_file
from omniquery.services.response_title import answers_from_items
from omniquery.tests.utils import delete_test_docs, sync_records_of


def picture(kind="WEBP"):
	content = io.BytesIO()
	Image.new("RGB", (8, 6), "white").save(content, kind)
	return "data:image/webp;base64," + base64.b64encode(content.getvalue()).decode()


class TestAnswerFiles(FrappeTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		frappe.set_user("Administrator")
		suffix = uuid.uuid4().hex[:6]
		cls.project = frappe.get_doc(
			{"doctype": "OmniQuery Project", "project_name": f"Pictures {suffix}", "status": "Active", "grantor_organization": "Test Grantor"}
		).insert(ignore_permissions=True)
		cls.template = frappe.get_doc(
			{"doctype": "OmniQuery Template", "title": f"Pictures {suffix}", "project": cls.project.name, "version": 1, "is_public_citizen_link": 1}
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

	def setUp(self):
		self.file = f"{uuid.uuid4()}.webp"

	def tearDown(self):
		frappe.set_user("Administrator")

	def submission(self, **item):
		answer = {"question_code": "photo", "question_label": "Photo", "value": {"file": self.file}, **item}
		return {"idempotency_key": str(uuid.uuid4()), "survey_template": self.template.name, "items": [answer]}

	def submit(self, user="Administrator", **item):
		frappe.set_user(user)
		result = batch_push([self.submission(**item)])["results"][0]
		self.assertEqual(result["status"], "SUCCESS", result)
		return result["doc_name"]

	def files(self, response):
		return frappe.get_all("File", {"attached_to_name": response}, ["file_url", "is_private"])

	def item(self, response):
		return frappe.get_doc("OmniQuery Response", response).items[0]

	def test_the_picture_lands_on_its_answer_once(self):
		response = self.submit()
		first = upload_answer_file(response, self.file, picture())
		again = upload_answer_file(response, self.file, picture())
		self.assertEqual(first["file_url"], again["file_url"])
		self.assertEqual(self.item(response).attachment_file, first["file_url"])
		self.assertEqual([f.is_private for f in self.files(response)], [1])

	def test_the_device_names_its_interview_by_its_own_id(self):
		submission = self.submission()
		batch_push([submission])
		self.assertEqual(upload_answer_file(submission["idempotency_key"], self.file, picture())["status"], "SUCCESS")

	def test_only_a_picture_its_answers_name_is_taken(self):
		response = self.submit()
		with self.assertRaises(frappe.ValidationError):
			upload_answer_file(response, f"{uuid.uuid4()}.webp", picture())
		self.assertFalse(self.files(response))

	def test_a_draft_takes_no_picture(self):
		draft = sync_draft({"draft": self.submission()})["doc_name"]
		with self.assertRaises(frappe.ValidationError):
			upload_answer_file(draft, self.file, picture())

	def test_the_content_must_be_the_picture_the_name_says(self):
		response = self.submit()
		page = base64.b64encode(b"<script>alert(1)</script>").decode()
		for content in (page, picture("PNG"), "not base64!", "", None):
			with self.assertRaises(frappe.ValidationError, msg=str(content)[:20]):
				upload_answer_file(response, self.file, content)
		self.assertFalse(self.files(response))

	def test_a_name_that_is_not_the_apps_own_is_refused(self):
		for self.file in ("../../x.webp", "page.html", f"{uuid.uuid4()}.svg"):
			response = self.submit()
			with self.assertRaises(frappe.ValidationError, msg=self.file):
				upload_answer_file(response, self.file, picture())

	def test_a_guest_adds_pictures_only_to_a_guests_interview(self):
		staff, guest = self.submit(), self.submit("Guest")
		with self.assertRaises(frappe.PermissionError):
			upload_answer_file(staff, self.file, picture())
		self.assertEqual(upload_answer_file(guest, self.file, picture())["status"], "SUCCESS")

	def test_the_export_gives_the_address_and_the_title_leaves_it_out(self):
		response = self.submit()
		self.assertEqual(_answer(self.item(response), {}), "Not received yet")
		address = upload_answer_file(response, self.file, picture())["file_url"]
		self.assertEqual(_answer(self.item(response), {}), frappe.utils.get_url(address))
		self.assertEqual(answers_from_items([self.item(response)]), {})
