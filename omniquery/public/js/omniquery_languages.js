// The languages a survey is asked in are not the languages of the app's own screens, so all of
// them are offered here, found by their own name or their English one.
for (const doctype of ["OmniQuery Project", "OmniQuery Template"]) {
	frappe.ui.form.on(doctype, {
		refresh(frm) {
			frm.fields_dict.supported_languages.grid.update_docfield_property(
				"language", "filter_description", __("Search by the language's own name or its English one.")
			);
		},
		setup(frm) {
			frm.set_query("language", "supported_languages", (doc, cdt, cdn) => ({
				query: "omniquery.api.translations.search_languages",
				filters: {
					already_added: doc.supported_languages.filter((row) => row.name !== cdn && row.language).map((row) => row.language),
				},
			}));
		},
	});
}
