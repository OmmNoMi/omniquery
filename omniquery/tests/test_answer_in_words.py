import json

import frappe
from frappe.tests.utils import FrappeTestCase


class TestAnswerInWords(FrappeTestCase):
	"""Each row of an interview says its answer in words, whatever kind of question it was."""

	def answer(self, value=None, **fields):
		stored = {"value_json": json.dumps(value)} if isinstance(value, list | dict) else {"value_text": value}
		doc = frappe.get_doc({"doctype": "OmniQuery Response", "items": [{"question_code": "q", **stored, **fields}]})
		# the form reads the row this way
		return doc.as_dict()["items"][0]["answer"]

	def test_text_and_numbers_read_as_given(self):
		self.assertEqual(self.answer("Hand pump"), "Hand pump")
		self.assertEqual(self.answer(None, value_numeric=3), "3")
		self.assertEqual(self.answer(None, value_numeric=2.5), "2.5")
		self.assertEqual(self.answer(None, value_numeric=1234567), "1234567")
		self.assertEqual(self.answer("0", value_numeric=0), "0")

	def test_ticked_choices_are_listed(self):
		self.assertEqual(self.answer(["Paddy", "Sugarcane"]), "Paddy, Sugarcane")
		self.assertEqual(self.answer(["Goat"]), "Goat")
		self.assertEqual(self.answer([]), "")

	def test_each_row_of_a_table_is_on_its_own_line(self):
		self.assertEqual(self.answer({"Water": "Good", "Roads": ["Bad", "Narrow"]}), "Water: Good\nRoads: Bad, Narrow")
		self.assertEqual(self.answer([{"Name": "Asha", "Age": 30}, {"Name": "Ravi"}]), "Name: Asha, Age: 30\nName: Ravi")

	def test_a_picture_says_whether_it_arrived_and_not_where_it_is_stored(self):
		self.assertEqual(self.answer({"file": "a.png"}, attachment_file="/private/files/a.png"), "Picture received")
		self.assertEqual(self.answer({"file": "a.png"}), "Not received yet")

	def test_no_answer_is_empty(self):
		self.assertEqual(self.answer(None), "")
		self.assertEqual(self.answer(None, value_numeric=0), "")

	def test_json_that_cannot_be_read_is_shown_as_stored(self):
		self.assertEqual(self.answer(None, value_json="{broken"), "{broken")
