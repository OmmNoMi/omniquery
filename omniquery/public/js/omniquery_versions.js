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

// A question's own choices, {label: the words, value: the answer kept}: one per line, or the JSON of older surveys.
// A renamed choice is kept under the answer it had (services/renamed_choices.py).
omniquery.own_choices = ({ options_json, renamed_choices }) => {
	const kept = frappe.utils.is_json(options_json) ? JSON.parse(options_json) : null;
	const answers = renamed_answers(renamed_choices);
	let choices = (options_json || "").split("\n").map((line) => line.trim()).filter(Boolean);
	if (kept && typeof kept === "object") choices = Array.isArray(kept) ? kept : Object.values(kept).flat();
	return choices.map((choice) => {
		const value = String(choice?.value ?? choice?.label ?? choice);
		return { label: String(choice?.label ?? value), value: answers[value] ?? value };
	});
};

const renamed_answers = (kept) => (typeof kept === "string" ? JSON.parse(kept || "{}") : kept) || {};

// In a new version, "Cane Sugar" where "Sugarcane" was can be the same answer under a new name, or another choice.
// Only the author knows, so saving asks once for each such choice.
omniquery.ask_about_renamed_choices = async (frm, rows) => {
	if (!frm.doc.amended_from) return;
	const original = await frappe.db.get_doc(frm.doctype, frm.doc.amended_from);
	const unclear = rows.flatMap((row) => {
		const earlier = (original.questions || [original]).find((other) => other.question_code === row.question_code);
		return earlier ? choices_to_ask_about(row, earlier) : [];
	});
	if (!unclear.length) return;

	const answers = await ask_what_changed(unclear);
	if (!answers) {
		frappe.validated = false;
		return;
	}
	unclear.forEach(({ row, choice }, index) => {
		// kept under its own words: a new choice, and nobody is asked about it again
		const renamed = { ...renamed_answers(row.renamed_choices), [choice.label]: answers[`choice_${index}`] };
		frappe.model.set_value(row.doctype, row.name, "renamed_choices", JSON.stringify(renamed));
	});
};

function choices_to_ask_about(row, earlier) {
	const [before, now] = [omniquery.own_choices(earlier), omniquery.own_choices(row)];
	const settled = renamed_answers(row.renamed_choices);
	const gone = before.filter((choice) => !now.some(({ value }) => value === choice.value));
	const is_new = ({ label, value }) => !(label in settled) && !before.some((choice) => choice.value === value);
	if (!gone.length) return [];
	return now
		.map((choice, index) => ({ row, choice, gone, same_place: gone.find((other) => other.value === before[index]?.value) }))
		.filter(({ choice }) => is_new(choice));
}

function ask_what_changed(unclear) {
	return new Promise((resolve) => {
		let answers = null;
		const dialog = new frappe.ui.Dialog({
			title: __("New Name or New Choice?"),
			fields: [
				{
					fieldtype: "HTML",
					options: `<p>${__("A new name keeps the answers already given and the translation. A new choice is counted on its own.")}</p>`,
				},
				...unclear.map(({ row, choice, gone, same_place }, index) => ({
					fieldname: `choice_${index}`,
					fieldtype: "Select",
					label: __("“{0}”", [choice.label]),
					description: frappe.utils.escape_html(row.custom_label_override || row.label_en || ""),
					options: [
						...gone.map(({ label, value }) => ({ label: __("New name for “{0}”", [label]), value })),
						{ label: __("A new choice"), value: choice.label },
					],
					default: same_place?.value || choice.label,
				})),
			],
			primary_action_label: __("Save"),
			primary_action: (values) => {
				answers = values;
				dialog.hide();
			},
			secondary_action_label: __("Keep Editing"),
			secondary_action: () => dialog.hide(),
			on_hide: () => resolve(answers),
		});
		dialog.show();
	});
}
