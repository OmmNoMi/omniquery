frappe.listview_settings["OmniQuery Response"] = {
	add_fields: ["survey_status", "audio_recording", "gps_latitude", "gps_longitude", "captured_at_local"],
	// OmniDesk's card shows this check as a badge, only where it is set
	formatters: {
		is_outlier_flagged: (value) => (cint(value) ? __("Unusual timing or place") : ""),
	},
	get_indicator(doc) {
		const colours = {
			Approved: "green",
			"Audit Flagged": "red",
			Rejected: "red",
			"Supervisor Verified": "blue",
			Submitted: "orange",
		};
		const status = doc.survey_status || "Draft";
		return [__(status), colours[status] || "gray", `survey_status,=,${status}`];
	},
	button: {
		show: function(doc) {
			return Boolean(doc.audio_recording);
		},
		get_label: function() {
			return __("Audio");
		},
		get_description: function(doc) {
			return __("Play interview audio recording");
		},
		action: function(doc) {
			if (!doc.audio_recording) return;

			const d = new frappe.ui.Dialog({
				title: __("Recording of {0}", [frappe.utils.escape_html(doc.title || doc.name)]),
				fields: [
					{
						fieldtype: "HTML",
						fieldname: "audio_html",
						options: `
							<div class="p-3 text-center">
								<audio controls autoplay style="width: 100%; height: 44px; border-radius: 8px;">
									<source src="${frappe.utils.escape_html(doc.audio_recording)}">
									Your browser does not support audio playback.
								</audio>
							</div>
						`
					}
				],
				primary_action_label: __("Close"),
				primary_action: function() {
					d.hide();
				}
			});
			d.show();
		}
	}
};
