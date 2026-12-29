// Copyright (c) 2026, OmmNoMi Automation LLP and contributors
// For license information, please see license.txt

frappe.ui.form.on("OmniQuery Settings", {
	setup(frm) {
		// only the languages the app is translated into
		frm.set_query("default_app_language", () => ({
			filters: { name: ["in", frm.doc.__onload?.app_languages || []] },
		}));
	},
});
