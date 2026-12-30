frappe.ui.form.on("OmniQuery Question", {
	onload(frm) {
		if (!frm.is_new() || !frm.doc.amended_from) return;
		// the server counts versions and clears the status; this only keeps the earlier ones out of sight
		frm.doc.question_version = cint(frm.doc.question_version) + 1;
		frm.doc.status = "Draft";
	},

	validate: (frm) => omniquery.ask_about_renamed_choices(frm, [frm.doc]),

	refresh(frm) {
		omniquery.show_versions(frm);
		if (!frm.is_new() && frm.doc.scope !== "Platform") {
			frm.add_custom_button(__("Share More Widely"), () => {
				open_elevate_scope_dialog(frm);
			}, __("Actions"));
		}
	},
});

function open_elevate_scope_dialog(frm) {
	const currentScope = frm.doc.scope || "Survey";
	const scopeOptions = currentScope === "Survey"
		? ["Project", "Workspace", "Platform"]
		: (currentScope === "Project" ? ["Workspace", "Platform"] : ["Platform"]);

	const d = new frappe.ui.Dialog({
		title: __("Share This Question More Widely"),
		fields: [
			{
				fieldname: "target_scope",
				fieldtype: "Select",
				label: __("Who Can Use It"),
				options: scopeOptions,
				default: scopeOptions[0],
				reqd: 1,
				onchange: () => {
					const val = d.get_value("target_scope");
					d.toggle_display("target_workspace", val === "Workspace" || val === "Project");
					d.toggle_display("target_project", val === "Project");
				}
			},
			{
				fieldname: "target_workspace",
				fieldtype: "Link",
				options: "OmniQuery Workspace",
				label: __("Workspace"),
				default: frm.doc.workspace,
				depends_on: "eval:doc.target_scope == 'Workspace' || doc.target_scope == 'Project'"
			},
			{
				fieldname: "target_project",
				fieldtype: "Link",
				options: "OmniQuery Project",
				label: __("Project"),
				default: frm.doc.project,
				depends_on: "eval:doc.target_scope == 'Project'"
			}
		],
		primary_action_label: __("Share"),
		primary_action: (values) => {
			d.hide();
			frappe.call({
				method: "omniquery.omniquery.doctype.omniquery_question.omniquery_question.elevate_question",
				args: {
					question_name: frm.doc.name,
					target_scope: values.target_scope,
					target_workspace: values.target_workspace,
					target_project: values.target_project
				},
				freeze: true,
				freeze_message: __("Copying the question..."),
				callback: (r) => {
					if (r.message && r.message.name) {
						frappe.show_alert({
							message: __("The shared question is ready."),
							indicator: "green"
						});
						frappe.set_route("Form", "OmniQuery Question", r.message.name);
					}
				}
			});
		}
	});
	d.show();
}
