frappe.ui.form.on("OmniQuery Question", {
	// Frappe's "Submit this document to confirm" says nothing about a question: offer_to_publish does
	setup(frm) {
		frm.show_submit_message = () => {};
		omniquery.show_labels(frm.doctype, ["field_category", "control_variant", "temporal_granularity"]);
	},

	onload(frm) {
		if (!frm.is_new() || !frm.doc.amended_from) return;
		// the server counts versions and clears the status; this only keeps the earlier ones out of sight
		frm.doc.question_version = cint(frm.doc.question_version) + 1;
		frm.doc.status = "Draft";
	},

	validate: (frm) => omniquery.ask_about_renamed_choices(frm, [frm.doc]),

	refresh(frm) {
		shape_question(frm);
		omniquery.show_versions(frm);
		if (frm.is_new()) {
			frm.set_intro(__("Write a question here to ask it in more than one survey. For one survey only, write it in that survey."), "blue");
			return;
		}
		if (!frm.get_docinfo()?.permissions?.write) return;
		offer_to_publish(frm);
		if (frm.doc.scope !== "Platform") {
			frm.add_custom_button(__("Share More Widely"), () => open_elevate_scope_dialog(frm), __("Actions"));
		}
		if (frm.doc.docstatus !== 1) return;
		const in_use = frm.doc.status === "Active";
		frm.add_custom_button(in_use ? __("Stop Using") : __("Use Again"), () => set_in_use(frm, !in_use), __("Actions"));
	},

	field_category: shape_question,
	control_variant: shape_question,
});

// The kinds the app can ask, in the words of who answers. Others are kept only where a question already has them.
const KINDS = {
	"Choice (Single)": [__("Pick one"), __("One answer from a few choices.")],
	"Choice (Multi)": [__("Pick several"), __("As many choices as apply.")],
	Numerical: [__("Number"), __("How many, how much, how old.")],
	Temporal: [__("Date or time"), __("Picked from a calendar or a clock.")],
	"Text Input": [__("Words"), __("Typed in the person's own words. Choices are easier to count later.")],
	Geographic: [__("Place (GPS)"), __("Where the interview takes place, read from the phone.")],
};
const WAYS = {
	"Choice (Single)": { Buttons: __("Buttons"), Combobox: __("List With Search"), Switch: __("Yes or No Switch") },
	"Choice (Multi)": { Buttons: __("Buttons"), Combobox: __("List With Search") },
	Numerical: { Slider: __("Slider"), Currency: __("Amount of Money"), Rating: __("Rating") },
};
const PARTS_OF_DATE = { Date: __("Date"), Time: __("Time") };

// Offers only what fits the kind of answer. What was chosen earlier stays, whatever it is.
function shape_question(frm) {
	const { field_category: kind, control_variant: shown, temporal_granularity: part } = frm.doc;
	const offer = (fieldname, labels, current) => {
		const all = !current || labels[current] ? labels : { ...labels, [current]: __(current) };
		frm.set_df_property(fieldname, "options", Object.entries(all).map(([value, label]) => ({ value, label })));
	};
	offer("field_category", Object.fromEntries(Object.entries(KINDS).map(([value, [label]]) => [value, label])), kind);
	frm.set_df_property("field_category", "description", KINDS[kind]?.[1] || "");
	offer("temporal_granularity", PARTS_OF_DATE, part);

	const ways = { Auto: __("Automatic"), ...WAYS[kind] };
	// a way of another kind means nothing for this one
	if (frm.doc.docstatus === 0 && shown && !ways[shown] && Object.values(WAYS).some((other) => other[shown])) {
		frm.set_value("control_variant", "Auto");
		return;
	}
	offer("control_variant", ways, shown);
	frm.toggle_display("shown_section", Boolean(WAYS[kind]) || !["Auto", "", undefined, null].includes(shown));
}

// Frappe's Submit, in the words of the library
function offer_to_publish(frm) {
	if (frm.doc.docstatus !== 0 || frm.is_dirty() || !frm.perm[0]?.submit) return;
	frm.set_intro(__("A draft. Publish it when the wording and the choices are right."), "blue");
	frm.page.set_primary_action(__("Publish"), () => frappe.confirm(
		__("Publish this question? Its wording and choices stay as they are from then on. Later changes go in a new version, and surveys that ask it keep theirs."),
		() => frm.save("Submit")
	));
}

async function set_in_use(frm, in_use) {
	const change = async () => {
		const method = "omniquery.omniquery.doctype.omniquery_question.omniquery_question.set_in_use";
		await frappe.xcall(method, { question_name: frm.doc.name, in_use });
		frm.reload_doc();
	};
	if (in_use) return change();
	frappe.confirm(__("Stop offering this question for new surveys? Surveys that ask it already keep it."), change);
}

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
				options: omniquery.who_can_use(scopeOptions),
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
