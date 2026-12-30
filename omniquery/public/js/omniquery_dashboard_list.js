// A project's shared dashboard opens as a dashboard. Any other keeps opening its form.
{
	const settings = (frappe.listview_settings["Dashboard"] ??= {});
	settings.add_fields = [...(settings.add_fields || []), "omniquery_project"];
	settings.get_form_link = (doc) =>
		`/desk/${doc.omniquery_project ? "dashboard-view" : "dashboard"}/${encodeURIComponent(doc.name)}`;
}
