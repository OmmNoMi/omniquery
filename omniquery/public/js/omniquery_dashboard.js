// The client report, the Excel file and the way back to the choices, on a project's shared dashboard.
{
	const REPORT = "OmniQuery Client Report";
	const dashboard_page = frappe.pages["dashboard-view"];
	const load = dashboard_page.on_page_load;
	dashboard_page.on_page_load = (wrapper) => {
		load(wrapper);
		$(wrapper).on("show", () => add_buttons(wrapper.page));
	};

	const add_buttons = async (page) => {
		page.clear_inner_toolbar();
		const last_drawn = frappe.dashboard;
		const route = frappe.get_route_str();
		const name = frappe.get_route()[1];
		if (!name) return;
		const about = await frappe.xcall("omniquery.api.dashboards.get_shared", { dashboard: name });
		if (!about) return;
		// Frappe empties the page's menu as it draws, and on a phone these buttons live in that menu.
		while (route === frappe.get_route_str() && (!frappe.dashboard || frappe.dashboard === last_drawn))
			await frappe.timeout(0.05);
		if (route !== frappe.get_route_str()) return;
		// Opened by its address, a dashboard is in no menu Frappe knows, so it lands in the first one.
		if (frappe.boot.module_sidebars.OmniQuery) {
			frappe.app.sidebar.select_shell("OmniQuery");
			frappe.app.sidebar.refresh_dock();
		}
		page.add_inner_button(__("Client Report"), () => open_report(about.name));
		page.add_inner_button(__("Excel"), () =>
			window.open(
				`/api/method/omniquery.api.dashboards.download_excel?${new URLSearchParams({
					dashboard: about.name,
				})}`
			)
		);
		if (about.can_share)
			page.add_inner_button(__("Change What It Shows"), () => {
				frappe.route_options = { project: about.project };
				frappe.set_route("omniquery-analytics");
			});
	};

	// A question is often longer than the 40 letters Frappe keeps of a chart's title.
	const { chart } = frappe.widget.widget_factory;
	const { set_chart_title } = chart.prototype;
	chart.prototype.set_chart_title = function () {
		if (this.chart_doc?.source === "OmniQuery Shared Results") this.set_title();
		else set_chart_title.call(this);
	};

	// Frappe's print page, with the report picked. It takes the format from the form it is given.
	// Like a real form, this one points at itself: that keeps the router from writing it into the address.
	const open_report = async (name) => {
		const doc = await frappe.model.with_doc("Dashboard", name);
		await frappe.model.with_doctype("Dashboard");
		const meta = { ...frappe.get_meta("Dashboard"), default_print_format: REPORT };
		const frm = { doctype: "Dashboard", docname: name, doc, meta };
		frm.frm = frm;
		frappe.route_options = { frm };
		frappe.set_route("print", "Dashboard", name);
	};
}
