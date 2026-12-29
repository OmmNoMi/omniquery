from frappe.model.document import Document
from frappe.utils import get_fullname


class TeamMember(Document):
	"""A person in a workspace's or a project's team. The name is read, never stored, so it cannot go stale."""

	@property
	def full_name(self):
		return get_fullname(self.user) if self.user else ""

	@full_name.setter
	def full_name(self, value):
		"""Frappe writes what fetch_from finds onto the row. fetch_from is there for the form, before a save."""
