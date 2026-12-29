frappe.ui.form.on("OmniQuery Template", {
	setup(frm) {
		// Frappe's "Submit this document to confirm" says nothing about a survey: offer_to_publish does
		frm.show_submit_message = () => {};
	},

	onload(frm) {
		if (!frm.is_new() || !frm.doc.amended_from) return;
		// the server counts versions; this only keeps the earlier number off a new version
		frm.doc.version = cint(frm.doc.version) + 1;
		frm.doc.replaces_earlier_version = 1;
		// Frappe copies these from the published survey; the server clears them on save
		frm.doc.status = "Draft";
		frm.doc.published_at = null;
	},

	refresh(frm) {
		offer_sections(frm);
		if (frm.is_new()) return;

		const open_in_app = frm.doc.docstatus === 0 ? __("Preview") : __("Open in App");
		frm.add_custom_button(open_in_app, () => window.open(`/omniquery/${encodeURIComponent(frm.doc.name)}`, "_blank"));
		frm.add_custom_button(__("Results"), () =>
			frappe.set_route("omniquery-analytics", { survey_template: frm.doc.name }));
		frm.add_custom_button(__("Translate"), () => omniquery.translate_survey(frm));
		frm.add_custom_button(__("Export Answers (CSV)"), () => {
			const method = "/api/method/omniquery.api.export.export_flattened_responses";
			window.open(`${method}?template_name=${encodeURIComponent(frm.doc.name)}`, "_blank");
		}, __("Actions"));
		show_newer_version(frm);
		offer_to_publish(frm);
	},

	sections_add: offer_sections,
	sections_remove: offer_sections,
	sections_move: (frm) => keep_dragged_order(frm, "sections"),
	questions_move: (frm) => keep_dragged_order(frm, "questions"),
});

frappe.ui.form.on("OmniQuery Section", {
	section_title: offer_sections,
	sections_add: offer_sections,
	sections_remove: offer_sections,
	sections_move: (frm) => keep_dragged_order(frm, "sections"),
});

frappe.ui.form.on("OmniQuery Template Question Reference", {
	// the row is known by its question, also when that comes from the library
	async question(frm, doctype, name) {
		const { question } = locals[doctype][name];
		const { message } = question ? await frappe.db.get_value("OmniQuery Question", question, "label_en") : {};
		frappe.model.set_value(doctype, name, "label_en", message?.label_en || "");
	},
	questions_move: (frm) => keep_dragged_order(frm, "questions"),
});

// a question picks its section by title; one written just now has no code until the survey is saved
function offer_sections(frm) {
	const sections = (frm.doc.sections || [])
		.filter((row) => row.section_title)
		.map((row) => ({ label: row.section_title, value: row.section_code || row.section_title }));
	frm.fields_dict.questions.grid.update_docfield_property("section_code", "options", sections);
	// the questions stand under their sections
	frm.refresh_field("questions");
}

// saving sorts the rows by display_order, which would undo a drag
function keep_dragged_order(frm, table) {
	(frm.doc[table] || []).forEach((row) => (row.display_order = row.idx));
	frm.dirty();
}

// Frappe's Submit, in the words of a survey. Its form goes back to "Save" by itself while something is changed
function offer_to_publish(frm) {
	if (frm.doc.docstatus !== 0 || frm.is_dirty() || !frm.perm[0]?.submit) return;
	frm.set_intro(__("Only your team sees this draft. Publish it when the questions are ready."), "blue");
	const question = __("Publish this survey? Its questions stay as they are from then on; later changes go in a new version.");
	frm.page.set_primary_action(__("Publish"), () => frappe.confirm(question, () => frm.save("Submit")));
}

// a published survey never changes: it is edited as a new version
async function show_newer_version(frm) {
	if (frm.doc.docstatus === 0) return;
	const { message: newer } = await frappe.db.get_value("OmniQuery Template", { amended_from: frm.doc.name }, ["name", "version", "docstatus"]);
	if (newer?.name) {
		const link = frappe.utils.get_form_link("OmniQuery Template", newer.name, true, __("Version {0}", [newer.version]));
		frm.set_intro(newer.docstatus === 0 ? __("{0} is being prepared.", [link]) : __("{0} came after this one.", [link]), "blue");
	} else if (frm.doc.docstatus === 1 && frm.perm[0]?.amend) {
		frm.add_custom_button(__("Edit as New Version"), () => frm.amend_doc());
	}
}
