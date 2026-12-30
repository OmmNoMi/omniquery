// A published survey and a library question in use never change: they are edited as a new version.
frappe.provide("omniquery");

omniquery.show_versions = async (frm) => {
	if (frm.is_new() || frm.doc.docstatus === 0) return;
	const version_field = frm.doctype === "OmniQuery Question" ? "question_version" : "version";
	const { message: newer } = await frappe.db.get_value(frm.doctype, { amended_from: frm.doc.name }, ["name", version_field, "docstatus"]);
	if (newer?.name) {
		const link = frappe.utils.get_form_link(frm.doctype, newer.name, true, __("Version {0}", [newer[version_field]]));
		frm.set_intro(newer.docstatus === 0 ? __("{0} is being prepared.", [link]) : __("{0} came after this one.", [link]), "blue");
	} else if (frm.doc.docstatus === 1 && frm.perm[0]?.amend) {
		frm.add_custom_button(__("Edit as New Version"), () => frm.amend_doc());
	}
};
