// The team's name fills in as soon as a person is picked. Frappe's own row form does this through fetch_from;
// OmniDesk's row dialog sets the value without it, and the card would say "Row #4" until the form is saved.
["OmniQuery Workspace Member", "OmniQuery Project Member"].forEach((doctype) =>
	frappe.ui.form.on(doctype, {
		async user(frm, cdt, cdn) {
			const { user } = locals[cdt][cdn];
			const found =
				user &&
				(await frappe.xcall("frappe.client.validate_link_and_fetch", {
					doctype: "User",
					docname: user,
					fields_to_fetch: ["full_name"],
				}));
			// the person may have been changed again while the name was on its way
			if (locals[cdt][cdn]?.user === user) {
				await frappe.model.set_value(cdt, cdn, "full_name", found?.full_name || "");
			}
		},
	})
);

// Someone without a login cannot be picked in the team table, so they are invited by email.
const ROLE_NOTES = {
	"Project User": __("Asks the questions in the field app."),
	"Project Viewer": __("Reads the answers and results."),
	"Project Analyst": __("Reads the answers and results, and can export them."),
	"Project Manager": __("Asks questions, reads the answers and results, and can export them."),
	"Project Admin": __("Asks questions, reads the answers and results, and can export them."),
	"Workspace Member": __("Belongs to the workspace. Sees data only through the projects they are added to."),
	"Workspace Manager": __("Runs every project in this workspace and reviews its answers."),
	"Workspace Admin": __("Runs every project, and also decides who is in the team."),
};
const TEAM_ROLES = {
	"OmniQuery Workspace": ["OmniQuery Workspace Member", "workspace_role", "Workspace Manager"],
	"OmniQuery Project": ["OmniQuery Project Member", "project_role", "Project User"],
};

function invite_person(frm) {
	const [member, role_field, usual_role] = TEAM_ROLES[frm.doctype];
	const dialog = new frappe.ui.Dialog({
		title: __("Invite to {0}", [frm.get_title()]),
		fields: [
			{ fieldname: "email", fieldtype: "Data", options: "Email", label: __("Email"), reqd: 1 },
			{ fieldname: "full_name", fieldtype: "Data", label: __("Full Name"), reqd: 1 },
			{
				fieldname: "role",
				fieldtype: "Select",
				label: __("Role"),
				reqd: 1,
				default: usual_role,
				options: frappe.meta
					.get_docfield(member, role_field)
					.options.split("\n")
					.map((value) => ({ value, label: __(value, null, member) })),
				description: ROLE_NOTES[usual_role],
				onchange() {
					this.set_description(ROLE_NOTES[this.get_value()]);
				},
			},
		],
		primary_action_label: __("Invite"),
		async primary_action(values) {
			dialog.disable_primary_action();
			try {
				const { is_new } = await frappe.xcall("omniquery.api.getting_started.invite_person", {
					team: frm.doctype,
					name: frm.docname,
					...values,
				});
				dialog.hide();
				frappe.show_alert({
					message: is_new
						? __("{0} is in the team and gets an email to set a password.", [frappe.utils.escape_html(values.full_name).bold()])
						: __("{0} already had a login and is now in the team.", [frappe.utils.escape_html(values.email).bold()]),
					indicator: "green",
				});
				frm.reload_doc();
			} finally {
				dialog.enable_primary_action();
			}
		},
	});
	dialog.show();
}

Object.keys(TEAM_ROLES).forEach((doctype) =>
	frappe.ui.form.on(doctype, {
		refresh(frm) {
			if (frm.is_new() || !frm.perm[0]?.write) return;
			frm.add_custom_button(__("Invite Person"), async () => {
				// inviting saves the team on the server, so what is typed here goes first
				if (frm.is_dirty()) await frm.save();
				invite_person(frm);
			});
		},
	})
);
