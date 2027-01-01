// the server refuses these without a reason (omniquery_response.REASON_STATES)
const REASON_ACTIONS = ["Flag for Audit", "Reject"];

frappe.ui.form.on("OmniQuery Response", {
	refresh(frm) {
		render_audio_player(frm);
		render_gps_preview(frm);
		render_pictures(frm);
	},
	before_workflow_action(frm) {
		const action = frm.selected_workflow_action;
		if (REASON_ACTIONS.includes(action)) {
			// Frappe froze the page before calling this hook; unfreeze so the prompt can be used.
			// The promise never settles, so Frappe's own apply_workflow (which drops the reason) never runs.
			frappe.dom.unfreeze();
			prompt_review_reason(frm, action);
			return new Promise(() => {});
		}
	},
	audio_recording(frm) {
		render_audio_player(frm);
	},
	gps_latitude(frm) {
		render_gps_preview(frm);
	},
	gps_longitude(frm) {
		render_gps_preview(frm);
	},
});

function prompt_review_reason(frm, action) {
	const label = action === "Reject" ? __("Rejection Reason") : __("Audit Flag Reason");
	frappe.prompt(
		[{ fieldname: "reason", fieldtype: "Small Text", label, reqd: 1 }],
		({ reason }) =>
			frappe
				.xcall("omniquery.omniquery.doctype.omniquery_response.omniquery_response.apply_response_workflow", {
					doc: frm.doc.name,
					action,
					reason,
				})
				.then(() => {
					frm.selected_workflow_action = null;
					frm.reload_doc();
				}),
		__(action),
		__("Confirm")
	);
}

function render_audio_player(frm) {
	// only this site's own files: opening a form must not fetch from an address someone typed in
	if (!/^\/(private\/)?files\//.test(frm.doc.audio_recording || "")) {
		frm.get_field("audio_recording").set_description("");
		return;
	}

	const audioUrl = frappe.utils.escape_html(frm.doc.audio_recording);
	const playerId = `audio_el_${frm.doc.name.replace(/[^a-zA-Z0-9]/g, '_')}`;
	const audioHtml = `
		<div class="mt-2 p-3 border rounded shadow-xs" style="background-color: var(--fg-color, #f8fafc); border-color: var(--border-color, #e2e8f0); border-radius: 8px;">
			<div class="d-flex align-items-center justify-content-between mb-2">
				<div class="text-muted small" style="font-weight: 600;">
					<i class="fa fa-headphones mr-1 text-primary"></i> ${__("Interview Audio Recording")}
				</div>
				<div class="btn-group btn-group-sm" role="group" aria-label="${__("Playback Speed")}">
					<button type="button" class="btn btn-default btn-xs speed-btn" data-speed="0.8">0.8x</button>
					<button type="button" class="btn btn-primary btn-xs speed-btn font-weight-bold" data-speed="1.0">1.0x</button>
					<button type="button" class="btn btn-default btn-xs speed-btn" data-speed="1.5">1.5x</button>
					<button type="button" class="btn btn-default btn-xs speed-btn" data-speed="2.0">2.0x</button>
				</div>
			</div>
			<audio id="${playerId}" controls preload="metadata" style="width: 100%; height: 40px; border-radius: 6px;">
				<source src="${audioUrl}">
				${__("Your browser does not support the audio element.")}
			</audio>
		</div>
	`;
	frm.get_field("audio_recording").set_description(audioHtml);

	// Bind speed controls
	setTimeout(() => {
		const $wrapper = frm.get_field("audio_recording").$wrapper;
		if (!$wrapper) return;
		const audioEl = $wrapper.find(`#${playerId}`)[0];
		if (!audioEl) return;

		$wrapper.find(".speed-btn").on("click", function() {
			const speed = parseFloat($(this).data("speed"));
			if (audioEl) audioEl.playbackRate = speed;
			$wrapper.find(".speed-btn").removeClass("btn-primary font-weight-bold").addClass("btn-default");
			$(this).removeClass("btn-default").addClass("btn-primary font-weight-bold");
		});
	}, 100);
}

// The photos and signatures under the answers, so a reviewer need not open each row
function render_pictures(frm) {
	const pictures = (frm.doc.items || [])
		// only this site's own files, as for the recording
		.filter((item) => /^\/(private\/)?files\//.test(item.attachment_file || ""))
		.map((item) => {
			const url = frappe.utils.escape_html(item.attachment_file);
			const label = frappe.utils.escape_html(item.question_label || item.question_code);
			return `<figure class="mr-4 mb-4">
				<a href="${url}" target="_blank" rel="noopener noreferrer">
					<img src="${url}" alt="${label}" class="border rounded" style="max-width: 100%; max-height: 240px;">
				</a>
				<figcaption class="mt-1">${label}</figcaption>
			</figure>`;
		});
	// not in the table's own description: OmniDesk hides Frappe's table when it draws the answers as cards
	frm.get_field("pictures").$wrapper.html(pictures.length ? `<div class="d-flex flex-wrap">${pictures.join("")}</div>` : "");
	frm.toggle_display("pictures_section", pictures.length > 0);
}

// The coordinates are the respondent's, so no map loads by itself: that would send them to another
// site each time the form is opened. The reviewer opens the map when they need it (#61).
function render_gps_preview(frm) {
	const lat = Number(frm.doc.gps_latitude);
	const lng = Number(frm.doc.gps_longitude);
	// 0,0 is what an empty coordinate reads as; gps_status says whether there is a fix (#27)
	const map_link =
		frm.doc.gps_status === "Captured"
			? `<a href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}" target="_blank" rel="noopener noreferrer">${__("Open in OpenStreetMap")}</a>`
			: "";
	frm.get_field("gps_status").set_description(map_link);
}
