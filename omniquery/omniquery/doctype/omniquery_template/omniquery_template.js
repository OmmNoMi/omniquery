frappe.ui.form.on("OmniQuery Template", {
	setup(frm) {
		// Frappe's "Submit this document to confirm" says nothing about a survey: offer_to_publish does
		frm.show_submit_message = () => {};
		// a question that a newer version replaced is offered no more; a row that asks it already may keep it
		frm.set_query("question", "questions", (_doc, doctype, name) =>
			frappe.get_doc(doctype, name)?.question ? {} : { filters: { status: ["!=", "Inactive"] } });
	},

	onload(frm) {
		if (!frm.is_new() || !frm.doc.amended_from) return;
		// the server counts versions; this only keeps the earlier number off a new version
		frm.doc.version = cint(frm.doc.version) + 1;
		frm.doc.replaces_earlier_version = 1;
		// Frappe copies these from the published survey; the server clears them on save
		frm.doc.status = "Draft";
		frm.doc.published_at = null;
	},

	refresh(frm) {
		offer_sections(frm);
		if (frm.is_new()) return;

		if (frm.doc.status === "Deprecated") {
			frm.page.set_indicator(__("Not in use"), "gray");
		} else {
			const open_in_app = frm.doc.docstatus === 0 ? __("Preview") : __("Open in App");
			frm.add_custom_button(open_in_app, () => window.open(`/omniquery/${encodeURIComponent(frm.doc.name)}`, "_blank"));
		}
		frm.add_custom_button(__("Answers"), () =>
			frappe.set_route("List", "OmniQuery Response", { survey_template: frm.doc.name }));
		frm.add_custom_button(__("Results"), () =>
			frappe.set_route("omniquery-analytics", { survey_template: frm.doc.name }));
		frm.add_custom_button(__("Export Answers (CSV)"), () => {
			const method = "/api/method/omniquery.api.export.export_flattened_responses";
			window.open(`${method}?template_name=${encodeURIComponent(frm.doc.name)}`, "_blank");
		}, __("Actions"));
		omniquery.show_versions(frm);
		show_overview(frm);
		offer_to_publish(frm);
	},

	sections_add: offer_sections,
	sections_remove: offer_sections,
	sections_move: (frm) => keep_dragged_order(frm, "sections"),
	questions_move: (frm) => keep_dragged_order(frm, "questions"),
});

frappe.ui.form.on("OmniQuery Section", {
	section_title: offer_sections,
	sections_add: offer_sections,
	sections_remove: offer_sections,
	sections_move: (frm) => keep_dragged_order(frm, "sections"),
});

frappe.ui.form.on("OmniQuery Template Question Reference", {
	// the row is known by its question, also when that comes from the library
	async question(frm, doctype, name) {
		const { question } = locals[doctype][name];
		const { message } = question ? await frappe.db.get_value("OmniQuery Question", question, "label_en") : {};
		frappe.model.set_value(doctype, name, "label_en", message?.label_en || "");
	},
	// Frappe's own row form, and OmniDesk's window over the cards
	form_render: (frm, doctype, name) =>
		shape_question_form(frm, locals[doctype][name], frm.fields_dict.questions.grid.grid_rows_by_docname[name]?.grid_form),
	card_dialog_render: (frm, doctype, name) => shape_question_form(frm, locals[doctype][name], frm.card_row_dialog),
	questions_move: (frm) => keep_dragged_order(frm, "questions"),
});

// The survey at a glance, in the words of its card in the list
async function show_overview(frm) {
	const { name } = frm.doc;
	const cards = await frappe.xcall("omniquery.api.card_details.get_card_details", { doctype: frm.doctype, names: [name] });
	const card = cards[name];
	// a slower answer for a survey the reader has already left
	if (!card || frm.doc.name !== name) return;
	const shown = [
		[card.totals, "blue"],
		[card.to_review, card.review_state ? "orange" : "green"],
		[card.asks, "gray"],
		[card.open_to, "gray"],
	];
	shown.filter(([text]) => text).forEach(([text, colour]) => frm.dashboard.add_indicator(frappe.utils.escape_html(text), colour));
}

// a question picks its section by title; one written just now has no code until the survey is saved
function offer_sections(frm) {
	const sections = (frm.doc.sections || [])
		.filter((row) => row.section_title)
		.map((row) => ({ label: row.section_title, value: row.section_code || row.section_title }));
	frm.fields_dict.questions.grid.update_docfield_property("section_code", "options", sections);
	// the questions stand under their sections
	frm.refresh_field("questions");
}

const CHOICE_TYPES = ["Single Choice (Radio)", "Single Choice (Dropdown)", "Multiple Choice (Checkbox)"];

// the ways the app can really show each answer type, in the author's words
const WAYS_TO_SHOW = {
	"Single Choice (Radio)": { Buttons: __("Buttons"), Combobox: __("List With Search"), Switch: __("Yes or No Switch") },
	"Single Choice (Dropdown)": { Buttons: __("Buttons"), Combobox: __("List With Search") },
	"Multiple Choice (Checkbox)": { Buttons: __("Buttons"), Combobox: __("List With Search") },
	Integer: { Slider: __("Slider") },
	Decimal: { Slider: __("Slider") },
};

const answer_hints = () => ({
	Text: __("A few words."),
	"Long Text": __("Several sentences."),
	Phone: __("A 10-digit mobile number. The app checks it."),
	"Range (Slider)": __("A number picked between the lowest and the highest answer."),
	"Single Choice (Radio)": __("Pick one. All choices are in view, best up to about six."),
	"Single Choice (Dropdown)": __("Pick one from a list with search, best when it is long."),
	"Multiple Choice (Checkbox)": __("Pick as many as apply."),
	"GPS Location": __("Where the interview takes place, read from the phone."),
	"Photo Upload": __("The app cannot take photos yet. The interviewer gets a text box."),
	"Digital Signature": __("The app cannot take signatures yet. The interviewer gets a text box."),
});

// Offers only what fits the question being written: how its answer type can be shown, the questions
// before it, and the choices of the one it depends on.
function shape_question_form(frm, row, form) {
	const fields = form?.fields_dict;
	if (!fields?.field_type) return;
	const value = (fieldname) => fields[fieldname]?.get_value() || "";
	const set = (fieldname, property, setting) => {
		const field = fields[fieldname];
		if (!field || JSON.stringify(field.df[property]) === JSON.stringify(setting)) return;
		field.df[property] = setting;
		field.refresh();
	};

	const by_type = () => {
		const [type, shown] = [value("field_type"), value("control_variant")];
		const ways = { Auto: __("Automatic"), ...WAYS_TO_SHOW[type] };
		// a way chosen earlier stays, whatever it is
		if (shown && !ways[shown]) ways[shown] = __(shown);
		set("control_variant", "options", Object.entries(ways).map(([value, label]) => ({ value, label })));
		set("field_type", "description", answer_hints()[type] || "");
	};
	const offer = (fieldname, choices) => {
		const field = fields[fieldname];
		if (field?.set_data) return field.set_data(choices);
		// a published survey's question is only read
		set(fieldname, "options", choices);
	};
	const answers = () => offer("ask_if_answer", choices_of(frm, value("ask_if_question")));
	const earlier_questions = () => {
		offer("ask_if_question", questions_with_choices_before(frm, row));
		fields.ask_if_question?.refresh();
		answers();
	};
	const library = async () => {
		const name = value("question");
		const known = name && (await library_question(name));
		// a slower answer for a question the author has already left
		if (value("question") !== name) return;
		const description = known
			? [
				[__(known.field_category), known.choices.map((choice) => choice.label).join(" · ")].filter(Boolean).join(": "),
				known.newer && __("A newer version is ready: “{0}”. Choose it here to ask that one.", [known.newer]),
			].filter(Boolean).join(" · ")
			: __("A question written before, with its choices and translations.");
		set("question", "description", frappe.utils.escape_html(description));
	};

	earlier_questions();
	by_type();
	library();
	const from_library = (frm.doc.questions || []).filter((other) => other.question && other.idx < row.idx);
	Promise.all(from_library.map((other) => library_question(other.question))).then(earlier_questions);
	on_change(fields.field_type, by_type);
	on_change(fields.question, library);
	on_change(fields.ask_if_question, () => {
		answers();
		const answer = value("ask_if_answer");
		const offered = choices_of(frm, value("ask_if_question"));
		if (answer && offered.length && !offered.some((choice) => choice.value === answer)) fields.ask_if_answer.set_value("");
	});
}

function on_change(field, handler) {
	if (!field) return;
	const earlier = field.df.onchange;
	field.df.onchange = function (...args) {
		earlier?.apply(this, args);
		handler();
	};
}

const code_of = (row) => row.question_code || row.label_en;

function questions_with_choices_before(frm, row) {
	return (frm.doc.questions || [])
		.filter((other) => other.name !== row.name && other.idx < row.idx && code_of(other) && choices_of(frm, code_of(other)).length)
		.map((other) => ({ label: other.custom_label_override || other.label_en, value: code_of(other) }));
}

// typed on the row, or in the library, where a choice has a code beside its words
function choices_of(frm, code) {
	const row = (frm.doc.questions || []).find((other) => code && code_of(other) === code);
	if (!row) return [];
	const typed = as_choices(row.options_json);
	if (typed.length) return typed;
	if (row.question) return library_questions[row.question]?.choices || [];
	return row.control_variant === "Switch" && CHOICE_TYPES.includes(row.field_type) ? as_choices("Yes\nNo") : [];
}

// one per line, or the JSON of surveys made before that
function as_choices(text) {
	const kept = frappe.utils.is_json(text) ? JSON.parse(text) : null;
	let choices = (text || "").split("\n").map((line) => line.trim()).filter(Boolean);
	if (kept && typeof kept === "object") choices = Array.isArray(kept) ? kept : Object.values(kept).flat();
	return choices.map((choice) => {
		const value = String(choice?.value ?? choice?.label ?? choice);
		return { label: String(choice?.label ?? value), value };
	});
}

// {name: a library question with its choices}, read once while the page is open
const library_questions = {};

async function library_question(name) {
	if (!library_questions[name]) {
		const { field_category, options_json, options_set } = await frappe.db.get_doc("OmniQuery Question", name);
		const listed = !options_json && options_set ? await frappe.db.get_doc("OmniQuery Option Set", options_set) : null;
		const choices = listed
			? listed.options.map((option) => ({ label: option.label_text || option.option_code, value: option.option_code }))
			: as_choices(options_json);
		const { message: newer } = await frappe.db.get_value("OmniQuery Question", { amended_from: name, docstatus: 1 }, "label_en");
		library_questions[name] = { field_category, choices, newer: newer?.label_en };
	}
	return library_questions[name];
}

// saving sorts the rows by display_order, which would undo a drag
function keep_dragged_order(frm, table) {
	(frm.doc[table] || []).forEach((row) => (row.display_order = row.idx));
	frm.dirty();
}

// Frappe's Submit, in the words of a survey. Its form goes back to "Save" by itself while something is changed
function offer_to_publish(frm) {
	if (frm.doc.docstatus !== 0 || frm.is_dirty() || !frm.perm[0]?.submit) return;
	frm.set_intro(__("Only your team sees this draft. Publish it when the questions are ready."), "blue");
	const question = __("Publish this survey? Its questions stay as they are from then on; later changes go in a new version.");
	frm.page.set_primary_action(__("Publish"), () => frappe.confirm(question, () => frm.save("Submit")));
}
