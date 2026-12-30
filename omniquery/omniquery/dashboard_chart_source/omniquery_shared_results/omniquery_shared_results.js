frappe.provide("frappe.dashboards.chart_sources");

// The survey and question of a shared chart are chosen on the Results page, so there is nothing to filter here.
frappe.dashboards.chart_sources["OmniQuery Shared Results"] = {
	method: "omniquery.omniquery.dashboard_chart_source.omniquery_shared_results.omniquery_shared_results.get",
	filters: [],
};
