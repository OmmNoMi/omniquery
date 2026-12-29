"""Several settings were shown and never read. Now that they work, a site keeps behaving as it did until
an admin chooses otherwise: no recording is cut short and no safety copy is deleted."""

import frappe

SETTINGS = "OmniQuery Settings"


def execute():
	frappe.db.set_single_value(
		SETTINGS,
		{"max_audio_duration_mins": 0, "dr_retention_days": 0, "enable_continuous_audio": 1, "auto_backup_on_submission": 1},
		update_modified=False,
	)
	frappe.db.delete("Singles", {"doctype": SETTINGS, "field": "enable_offline_sync"})
