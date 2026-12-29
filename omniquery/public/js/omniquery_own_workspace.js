// A new project, question or choice list starts in the workspace the person runs.
// Only the platform's own team may write for every workspace; the server refuses anyone else.
const PLATFORM_ROLES = ["System Manager", "OmniQuery Admin", "OmniQuery Manager"];

async function start_in_own_workspace(frm) {
	if (!frm.is_new() || frm.doc.workspace || PLATFORM_ROLES.some((role) => frappe.user.has_role(role))) return;
	if (frm.fields_dict.scope && frm.doc.scope === "Platform") frm.set_value("scope", "Workspace");
	// the list holds only the workspaces this person runs; with several, they pick
	const mine = await frappe.db.get_list("OmniQuery Workspace", { limit: 2 });
	if (mine.length === 1 && !frm.doc.workspace) frm.set_value("workspace", mine[0].name);
}

for (const doctype of ["OmniQuery Project", "OmniQuery Question", "OmniQuery Option Set"]) {
	frappe.ui.form.on(doctype, { refresh: start_in_own_workspace });
}
