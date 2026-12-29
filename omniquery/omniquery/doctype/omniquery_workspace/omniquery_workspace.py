import frappe
from frappe.model.document import Document
from frappe.utils import now_datetime

from omniquery.permissions import sync_changed_members, sync_members
from omniquery.site_settings import RECORDING_MINUTES, quality_limits, site_settings, validate_ranges


class OmniQueryWorkspace(Document):
	def autoname(self):
		if self.name and not self.name.startswith("format:"):
			return
		if getattr(self, "workspace_code", None):
			self.name = self.workspace_code.strip().upper()
			return
		if self.workspace_name and self.workspace_name.startswith("test-"):
			self.name = self.workspace_name
			return
		self.name = frappe.model.naming.make_autoname("OQW-.###")

	def before_import(self):
		# migrate deletes a workspace the app ships and creates it again; the site's own copy, with its
		# members and settings, wins over the file
		if frappe.db.exists(self.doctype, self.name):
			self.update(frappe.get_doc(self.doctype, self.name).as_dict())

	def onload(self):
		# the form says what the platform allows and starts the workspace's own limits from the platform's
		platform = site_settings()
		self.set_onload(
			"platform",
			{
				"allow_recording": platform.enable_continuous_audio,
				"recording_minutes": platform.max_audio_duration_mins,
				"quality_limits": quality_limits(),
			},
		)

	def validate(self):
		# every link to a workspace shows its title, and the OQW- id when it has none
		self.workspace_title = self.workspace_title or self.workspace_name
		self._ensure_admin_in_members()
		validate_ranges(self, {"max_audio_duration_mins": RECORDING_MINUTES})

	def on_update(self):
		sync_changed_members(self, "workspace_role")

	def after_delete(self):
		# the member rows are gone now, so each user is synced without this workspace
		sync_members({m.user for m in self.members})

	def _ensure_admin_in_members(self):
		if not self.workspace_admin:
			return
		admin_exists = any(m.user == self.workspace_admin for m in (self.members or []))
		if not admin_exists:
			self.append(
				"members",
				{
					"user": self.workspace_admin,
					"workspace_role": "Workspace Admin",
					"added_on": now_datetime(),
				},
			)
