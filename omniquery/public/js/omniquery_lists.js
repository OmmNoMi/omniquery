// Fills in what an OmniDesk card cannot read from its own record: totals, and the names of what it links to.
// card_layouts.py names these values and api/card_details.py works them out. Frappe's own list has none.
(() => {
	const COMPUTED = ["totals", "to_review", "run_by", "project_title", "collected_by", "choices", "answer_title", "reviewed_by"];
	const PAGE = 500; // MAX_CARDS in api/card_details.py

	const card_list = () => {
		const details = {};
		// a layout switch draws the cards again without a refresh, so the texts are kept here
		const text = (name, key) => (details[name] ? details[name][key] || "" : "…");

		const draw = (listview) =>
			listview.data.forEach(({ name }) => {
				const $card = listview.$result.find(`tr[data-name="${CSS.escape(name)}"]`);
				COMPUTED.forEach((key) =>
					$card.find(`.dt-list-value[data-fieldname="${key}"]`).text(text(name, key))
				);
			});

		return {
			formatters: Object.fromEntries(
				COMPUTED.map((key) => [key, (_value, _df, doc) => frappe.utils.escape_html(text(doc.name, key))])
			),
			async refresh(listview) {
				if (!listview.$result.find(".dt-list-value").length) return;
				const names = listview.data.map((doc) => doc.name);
				for (let start = 0; start < names.length; start += PAGE) {
					const found = await frappe.xcall("omniquery.api.card_details.get_card_details", {
						doctype: listview.doctype,
						names: names.slice(start, start + PAGE),
					});
					Object.assign(details, found);
					draw(listview);
				}
			},
		};
	};

	const LISTS = ["Workspace", "Project", "Template", "Response", "Question", "Option Set", "Supervisor Audit"];
	LISTS.map((kind) => `OmniQuery ${kind}`).forEach((doctype) => {
		const own = frappe.listview_settings[doctype] || {};
		const card = card_list();
		const formatters = { ...own.formatters, ...card.formatters };
		frappe.listview_settings[doctype] = { ...own, ...card, formatters };
	});
	const { formatters } = frappe.listview_settings["OmniQuery Workspace"];
	formatters.is_active = (value) => (cint(value) ? __("Active") : __("Inactive"));
})();
