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
