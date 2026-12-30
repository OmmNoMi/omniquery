// What an OmniDesk card cannot read from its own record: totals, next steps, and the names of what it links to.
// card_layouts.py names these values and api/card_details.py works them out. Frappe's own list has none.
(() => {
	const PAGE = 500; // MAX_CARDS in api/card_details.py

	const row_values = (doctype) => async (names) => {
		const values = {};
		for (let start = 0; start < names.length; start += PAGE) {
			const page = names.slice(start, start + PAGE);
			const args = { doctype, names: page };
			Object.assign(values, await frappe.xcall("omniquery.api.card_details.get_card_details", args));
		}
		return values;
	};

	// The doctype's own _list.js ran earlier, so its settings are kept.
	const add = (doctype, settings) => {
		const own = frappe.listview_settings[doctype] || {};
		const formatters = { ...own.formatters, ...settings.formatters };
		frappe.listview_settings[doctype] = { ...own, ...settings, formatters };
	};

	const LISTS = ["Workspace", "Project", "Template", "Response", "Question", "Option Set", "Supervisor Audit"];
	LISTS.map((kind) => `OmniQuery ${kind}`).forEach((doctype) => add(doctype, { row_values: row_values(doctype) }));

	add("OmniQuery Workspace", {
		formatters: { is_active: (value) => (cint(value) ? __("Active") : __("Inactive")) },
	});
	const filters_from = (method) => () => frappe.xcall(`omniquery.api.card_details.${method}`);
	add("OmniQuery Project", {
		list_title: __("Projects"),
		hide_name_filter: true,
		quick_filters: filters_from("get_project_filters"),
	});
	add("OmniQuery Template", {
		list_title: __("Surveys"),
		hide_name_filter: true,
		quick_filters: filters_from("get_survey_filters"),
		filters: [["status", "!=", "Deprecated"]], // opens on "In use"; replaced versions are one click away
		formatters: { status: (value) => (value === "Deprecated" ? __("Not in use") : __(value)) },
	});

	// Buttons of a survey's card and form
	frappe.provide("omniquery");
	const survey_path = (survey) => `/omniquery/${encodeURIComponent(survey.name)}`;
	omniquery.open_survey = (survey) => window.open(survey_path(survey), "_blank");
	omniquery.copy_survey_link = (survey) =>
		frappe.utils.copy_to_clipboard(window.location.origin + survey_path(survey), __("Link copied. Send it to the people who should answer."));
})();
