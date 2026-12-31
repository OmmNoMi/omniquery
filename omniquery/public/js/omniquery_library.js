// What a library question and a choice list share: who may change them, who can use them and where they are used.
const WHO_CAN_USE = {
	Platform: __("Every workspace"),
	Workspace: __("One workspace"),
	Project: __("One project"),
	Survey: __("One survey"),
};
frappe.provide("omniquery");
omniquery.who_can_use = (scopes = Object.keys(WHO_CAN_USE)) => scopes.map((value) => ({ value, label: WHO_CAN_USE[value] }));

// What the status is called on the lists too: omniquery_lists.js
const LIBRARY_STATUS = {
	"OmniQuery Question": { Draft: __("Draft"), Active: __("Published"), Inactive: __("Not in use") },
	"OmniQuery Option Set": { Draft: __("Draft"), Active: __("In use"), Inactive: __("Not in use") },
};

// Frappe shows a field that cannot be changed as its stored value. These have a plainer name for it.
omniquery.show_labels = (doctype, fieldnames) => fieldnames.forEach((fieldname) => {
	const field = frappe.meta.get_docfield(doctype, fieldname);
	if (!field) return;
	field.formatter = (value, df) => {
		const option = Array.isArray(df.options) && df.options.find((one) => one.value === value);
		return frappe.utils.escape_html(option ? option.label : __(value || ""));
	};
});

for (const doctype of ["OmniQuery Question", "OmniQuery Option Set"]) {
	const status = LIBRARY_STATUS[doctype];
	frappe.ui.form.on(doctype, {
		setup: () => omniquery.show_labels(doctype, ["scope", "status"]),
		refresh(frm) {
			frm.set_df_property("status", "options", Object.entries(status).map(([value, label]) => ({ value, label })));
			if (!frm.is_dirty() && status[frm.doc.status]) {
				frm.page.set_indicator(status[frm.doc.status], { Draft: "orange", Active: "green", Inactive: "gray" }[frm.doc.status]);
			}
			frm.set_df_property("scope", "options", omniquery.who_can_use());
			if (frm.is_new()) return;
			show_use(frm);
			// the form only knows the role's rights; the server also knows whose record this is
			if (!frm.get_docinfo()?.permissions?.write) {
				frm.disable_form();
				frm.set_intro(__("This is shared with every workspace. You can use it in your surveys, but not change it."), "blue");
				return;
			}
			frm.add_custom_button(__("Translate"), () => omniquery.translate_record(frm));
		},
		// saving sorts the rows by display_order, which would undo a drag
		options_move: keep_dragged_choices,
	});
}

frappe.ui.form.on("OmniQuery Option Item", { options_move: keep_dragged_choices });

function keep_dragged_choices(frm) {
	(frm.doc.options || []).forEach((row) => (row.display_order = row.idx));
	frm.dirty();
}

// The same facts as on its card, so a change is made knowing whom it reaches
async function show_use(frm) {
	const { name } = frm.doc;
	const cards = await frappe.xcall("omniquery.api.card_details.get_card_details", { doctype: frm.doctype, names: [name] });
	const card = cards[name];
	if (!card || frm.doc.name !== name) return;
	const text = (value) => frappe.utils.escape_html(value);
	frm.dashboard.stats_area_row?.empty();
	frm.dashboard.add_indicator(text([card.used, card.used_in].filter(Boolean).join(": ")), card.can_browse ? "green" : "gray");
	if (frm.doctype === "OmniQuery Question" && frm.doc.status === "Active" && !card.can_browse) {
		frm.set_intro(__("Ready to use. Open a survey you are writing and choose Add From Library."), "blue");
	}
	if (card.untranslated) frm.dashboard.add_indicator(text(card.untranslated), "orange");
}
