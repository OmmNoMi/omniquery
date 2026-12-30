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
	add("OmniQuery Project", {
		list_title: __("Projects"),
		hide_name_filter: true,
		quick_filters: () => frappe.xcall("omniquery.api.card_details.get_project_filters"),
	});
})();
