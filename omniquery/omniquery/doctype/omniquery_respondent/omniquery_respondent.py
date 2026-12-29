import hashlib

import frappe
from frappe import _
from frappe.model.document import Document

from omniquery.services.location import resolve_gps_status


class OmniQueryRespondent(Document):
	def autoname(self):
		# the same UID may exist in two workspaces, so the workspace is part of the name
		self.name = "-".join(filter(None, ("RESP", self.workspace, self.respondent_uid)))

	def validate(self):
		self._require_unique_uid()
		# a location typed in the form or imported counts as much as one the field app sent
		self.gps_status = resolve_gps_status(self.gps_latitude, self.gps_longitude, self.gps_status)

	def _require_unique_uid(self):
		same = {"respondent_uid": self.respondent_uid, "workspace": self.workspace or ["is", "not set"], "name": ["!=", self.name]}
		if frappe.db.exists("OmniQuery Respondent", same):
			frappe.throw(_("Respondent UID {0} is already registered in this workspace").format(self.respondent_uid), frappe.DuplicateEntryError)

	def before_save(self):
		if self.phone_number and not self.phone_hash:
			self.phone_hash = hashlib.sha256(self.phone_number.strip().encode("utf-8")).hexdigest()
