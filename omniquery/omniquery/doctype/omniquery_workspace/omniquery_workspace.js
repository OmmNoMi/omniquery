// Copyright (c) 2026, OmmNoMi Automation LLP and contributors
// For license information, please see license.txt

frappe.ui.form.on("OmniQuery Workspace", {
	refresh(frm) {
		const platform = frm.doc.__onload?.platform;
		if (!platform) return;
		if (!platform.allow_recording) {
			frm.set_df_property("allow_recording", "read_only", 1);
			frm.set_df_property("allow_recording", "description", __("Recording is turned off for the whole platform."));
		}
		if (platform.recording_minutes) {
			frm.set_df_property(
				"max_audio_duration_mins",
				"description",
				__("0 uses the platform's limit of {0} minutes. A longer time has no effect.", [platform.recording_minutes])
			);
		}
	},

	workspace_title(frm) {
		if (frm.is_new()) frm.set_value("workspace_name", frappe.scrub(frm.doc.workspace_title || "", "-"));
	},

	own_quality_checks(frm) {
		if (frm.doc.own_quality_checks) frm.set_value(frm.doc.__onload?.platform?.quality_limits || {});
	},
});
