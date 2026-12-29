# Copyright (c) 2026, OmmNoMi Automation LLP and contributors
# For license information, please see license.txt

import frappe
from frappe import _
from frappe.model.document import Document

from omniquery.site_settings import RECORDING_MINUTES, validate_ranges
from omniquery.www.omniquery import app_languages

# The least and most each number may be. A location needs a few seconds to be found at all
RANGES = {
	"gps_wait_seconds": (5, 120),
	"gps_reuse_seconds": (0, 3600),
	"max_audio_duration_mins": RECORDING_MINUTES,
}


class OmniQuerySettings(Document):
	def onload(self):
		self.set_onload("app_languages", [language["code"] for language in app_languages()])

	def validate(self):
		validate_ranges(self, RANGES)
		self.validate_app_language()

	def validate_app_language(self):
		languages = app_languages()
		if self.default_app_language not in [language["code"] for language in languages]:
			names = ", ".join(language["label"] for language in languages)
			frappe.throw(_("The app is available in these languages: {0}.").format(names))
