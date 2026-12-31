frappe.ui.form.on("OmniQuery Template", {
	setup(frm) {
		// Frappe's "Submit this document to confirm" says nothing about a survey: offer_to_publish does
		frm.show_submit_message = () => {};
		frm.set_query("question", "questions", (_doc, doctype, name) =>
			library_query(frm, { current: frappe.get_doc(doctype, name)?.question }));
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

	// the first save gives the survey its code, and Frappe opens the first tab again
	before_save(frm) {
		frm.writing_tab = frm.is_new() ? frm.get_active_tab() : null;
	},

	refresh(frm) {
		offer_library(frm);
		offer_sections(frm);
		show_team_choice(frm);
		// what was read for the survey open before this one
		frm.readiness = null;
		frm.get_field("translation_progress").html("");
		if (frm.is_new()) return;
		frm.writing_tab?.set_active();
		frm.writing_tab = null;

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

	validate: (frm) => omniquery.ask_about_renamed_choices(frm, frm.doc.questions || []),

	project: show_team_choice,
	limit_to_some: show_team_choice,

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
	// the row is known by its question and kind of answer, also when they come from the library
	async question(frm, doctype, name) {
		const { question } = locals[doctype][name];
		const known = question && (await frappe.xcall("omniquery.api.question_library.get_question_for_row", { question }));
		await frappe.model.set_value(doctype, name, known || { label_en: "" });
	},
	// Frappe's own row form, and OmniDesk's window over the cards
	// a new question goes where the last one is; beside a section, OmniDesk has already filled that section in
	questions_add(frm, doctype, name) {
		const row = locals[doctype][name];
		if (row.section_code) return;
		row.section_code = last_section(frm);
	},
	form_render: (frm, doctype, name) =>
		shape_question_form(frm, locals[doctype][name], frm.fields_dict.questions.grid.grid_rows_by_docname[name]?.grid_form),
	card_dialog_render: (frm, doctype, name) => shape_question_form(frm, locals[doctype][name], frm.card_row_dialog),
	questions_move: (frm) => keep_dragged_order(frm, "questions"),
});

// The survey at a glance, in the words of its card in the list
async function show_overview(frm) {
	const { name } = frm.doc;
	const asked = (frm.overview_asked = {});
	const [cards, languages] = await Promise.all([
		frappe.xcall("omniquery.api.card_details.get_card_details", { doctype: frm.doctype, names: [name] }),
		frappe.xcall("omniquery.api.translations.get_translation_progress", { template_name: name }),
	]);
	const card = cards[name];
	// a slower answer for a survey the reader has already left, or for an earlier refresh
	if (!card || frm.doc.name !== name || frm.overview_asked !== asked) return;
	frm.readiness = { ...card, languages };
	const untranslated = languages.filter((language) => language.missing);
	const shown = [
		[card.totals, "blue"],
		[card.to_review, card.review_state ? "orange" : "green"],
		[card.asks, "gray"],
		[card.open_to, card.needs_surveyors ? "orange" : "gray"],
		...untranslated.map(({ label, missing }) => [__("{0}: {1} not translated", [label, missing]), "gray"]),
	];
	shown.filter(([text]) => text).forEach(([text, colour]) => frm.dashboard.add_indicator(frappe.utils.escape_html(text), colour));
	const progress = languages.map((language) => `<p class="text-muted small">${frappe.utils.escape_html(translation_state(language))}</p>`);
	frm.get_field("translation_progress").html(progress.join(""));
	offer_team(frm, card);
}

const translation_state = ({ label, missing, total }) =>
	missing
		? __("{0}: {1} of {2} texts are still in English.", [label, missing, total])
		: __("{0}: everything is translated.", [label]);

// What is left to do once a survey is out
function offer_team(frm, card) {
	if (frm.doc.status !== "Published" || !card.needs_surveyors) return;
	const problem = __("Nobody can be sent out with this survey yet: its project has no surveyors.");
	const link = card.can_staff
		? ` <a href="${frappe.utils.get_form_link("OmniQuery Project", frm.doc.project)}">${__("Add surveyors")}</a>`
		: "";
	frm.set_intro(problem + link, "orange");
}

// Beside "Add Survey Question", where the questions are
function offer_library(frm) {
	const { grid } = frm.fields_dict.questions;
	const button = grid.add_custom_button(__("Add From Library"), () => choose_from_library(frm));
	if (!button.find("svg").length) button.prepend(frappe.utils.icon("library", "xs"));
	button.toggleClass("hidden", frm.doc.docstatus !== 0 || !frm.perm[0]?.write);
}

const listed = (value) => (value || "").split(",").map((part) => part.trim()).filter(Boolean);

// project roles that read answers and never add any (COLLECT_PROJECT_ROLES in permissions.py has the others)
const READS_ONLY = ["Project Analyst", "Project Viewer"];

// People are ticked by name, and the survey keeps them as the list the server checks. Roles are offered only
// where a survey already names some: the project's team has said who does what.
async function show_team_choice(frm) {
	if (!frm.doc.limit_to_some) return;
	const { project } = frm.doc;
	const { members = [] } = project ? await frappe.db.get_doc("OmniQuery Project", project).catch(() => ({})) : {};
	if (frm.doc.project !== project || !frm.doc.limit_to_some) return;

	const people = new Map(members.filter(({ project_role }) => !READS_ONLY.includes(project_role)).map(({ user, full_name, project_role }) => [
		user.toLowerCase(),
		__("{0} ({1})", [full_name || user, __(project_role, null, "OmniQuery Project Member")]),
	]));
	show_choices(frm, "team_people", "allowed_users", __("People"), people, __("Nobody in this project collects answers yet. Add people to the project first."));
	show_choices(frm, "team_roles", "allowed_roles", __("Everyone with this role"), new Map());
}

function show_choices(frm, holder, fieldname, label, offered, nothing) {
	const esc = frappe.utils.escape_html;
	const wrapper = frm.get_field(holder).$wrapper.empty();
	const chosen = listed(frm.doc[fieldname]).map((value) => (fieldname === "allowed_users" ? value.toLowerCase() : value));
	// someone who has left the team stays in the list until they are unticked
	chosen.filter((value) => !offered.has(value)).forEach((value) => offered.set(value, value));
	if (!offered.size) {
		if (nothing) wrapper.append(`<p class="text-muted">${esc(nothing)}</p>`);
		return;
	}
	const values = [...offered.keys()];
	const editable = frm.doc.docstatus === 0 && frm.perm[0]?.write;
	const control = frappe.ui.form.make_control({
		parent: wrapper,
		df: {
			fieldname: holder,
			fieldtype: "MultiCheck",
			label: esc(label),
			options: values.map((value, i) => ({ value: String(i), label: esc(offered.get(value)), checked: chosen.includes(value) })),
			sort_options: false,
			on_change: () => frm.set_value(fieldname, control.get_value().map((i) => values[i]).join(", ")),
		},
		render_input: true,
	});
	wrapper.attr({ role: "group", "aria-label": label });
	wrapper.find(":checkbox").prop("disabled", !editable);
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

// Only published questions that this survey may ask
const library_query = (frm, filters) => ({
	query: "omniquery.api.question_library.search_questions",
	filters: { project: frm.doc.project || "", survey: frm.is_new() ? "" : frm.doc.name, ...filters },
});

// Frappe's picker for many records at once. Each question shows its words, its choices and the languages it is ready in
async function choose_from_library(frm) {
	const [choices] = await Promise.all([
		frappe.xcall("omniquery.api.question_library.get_picker_filters"),
		new Promise((ready) => frappe.model.with_doctype("OmniQuery Question", ready)),
	]);
	const asked = (frm.doc.questions || []).map((row) => row.question).filter(Boolean);
	const sections = frm.fields_dict.questions.grid.get_docfield("section_code").options || [];
	const languages = (frm.readiness?.languages || []).map(({ code, label }) => ({ value: code, label: __("Ready in {0}", [label]) }));

	class LibraryPicker extends frappe.ui.form.MultiSelectDialog {
		// Frappe lays these out in three columns; here they stay in one row, and one under the other on a phone
		get_primary_filters() {
			return [
				{ fieldtype: "Data", fieldname: "search_term", label: __("Search"), placeholder: __("Question or choice") },
				...this.setters.flatMap((filter) => (frappe.is_mobile() ? [filter] : [{ fieldtype: "Column Break" }, filter])),
				{ fieldtype: "Section Break" },
			];
		}
		setup_results() {
			super.setup_results();
			this.$results.css({ height: "auto", maxHeight: "45vh", scrollPaddingTop: "40px" });
			$('<p class="text-muted small">')
				.text(__("These questions are ready to ask. Their choices and translations come with them."))
				.insertBefore(this.$results);
			this.$found = $('<p class="text-muted small" role="status">').insertAfter(this.$results);
		}
		bind_events() {
			super.bind_events();
			this.$results.on("keydown", ":checkbox", (event) => this.walk(event));
			this.$results.on("click", () => this.count_ticked());
			// Enter goes on to the questions found; Frappe would close the window and add what is ticked
			this.dialog.body.addEventListener("keydown", (event) => {
				const filtering = event.target.matches('[data-fieldname="search_term"], [data-fieldname="kind"], [data-fieldname="scope"], [data-fieldname="ready_in"]');
				if (!filtering || (event.key !== "Enter" && !(event.key === "ArrowDown" && event.target.matches("input")))) return;
				event.preventDefault();
				this.focus_on(this.$results.find(".list-item-container :checkbox")[0]);
			});
		}
		// one Tab stop for the whole list, and the arrow keys inside it
		walk(event) {
			const boxes = this.$results.find(":checkbox").toArray();
			const at = boxes.indexOf(event.target);
			const next = { ArrowDown: at + 1, ArrowUp: Math.max(at - 1, 0), Home: 0, End: boxes.length - 1 }[event.key];
			if (next === undefined) return;
			event.preventDefault();
			this.focus_on(boxes[next]);
		}
		focus_on(box) {
			if (!box) return;
			this.$results.find(":checkbox").attr("tabindex", -1);
			$(box).attr("tabindex", 0).trigger("focus");
			box.closest(".list-item").scrollIntoView({ block: "nearest" });
		}
		count_ticked() {
			const ticked = this.get_checked_values().length;
			const label = ticked > 1 ? __("Add {0} Questions", [ticked]) : ticked ? __("Add 1 Question") : __("Add to Survey");
			this.dialog.get_primary_btn().text(label);
		}
		// leaving a changed Search looks again, which would take the question just reached away
		render_result_list(...args) {
			const { itemName } = this.$results[0].contains(document.activeElement) ? document.activeElement.dataset : {};
			super.render_result_list(...args);
			if (itemName) this.focus_on(this.$results.find(":checkbox").filter((_index, box) => box.dataset.itemName === itemName)[0]);
		}
		async get_results() {
			await super.get_results();
			const boxes = this.$results.find(":checkbox");
			if (!boxes.is(":focus")) boxes.attr("tabindex", (index) => (index ? -1 : 0));
			this.$found.text([this.what_was_found(), asked.length && __("Questions already in this survey are not listed.")].filter(Boolean).join(" "));
			this.count_ticked();
		}
		what_was_found() {
			const { length } = this.results;
			if (length) return length === 1 ? __("1 question found.") : __("{0} questions found.", [length]);
			const { search_term, kind, scope, ready_in } = this.dialog.get_values(true);
			return search_term || kind || scope || ready_in
				? __("No question matches. Try another word, or fewer filters.")
				: __("There is no other published question this survey can use. Write one in the survey, or publish one under Questions.");
		}
		make_list_row(result = {}) {
			const row = super.make_list_row(result);
			const about = [result.kind_of_answer, result.choices].filter(Boolean).join(": ");
			const label = [result.question, about, result.belongs_to, result.translated_into].filter(Boolean).join(". ");
			row.find(":checkbox").attr("aria-label", label || __("All questions"));
			// a question is picked by its words, so they are never cut short
			const [, question] = row.find(".list-item__content").toArray();
			$(question).addClass("list-item__content--flex-2");
			row.find(".ellipsis").removeClass("ellipsis");
			if (about) {
				$(question).addClass("d-block").find(".result-row").addClass("bold");
				$('<div class="text-muted small">').text(about).appendTo(question);
			}
			return row;
		}
	}

	const picker = new LibraryPicker({
		doctype: "OmniQuery Question",
		size: "large",
		setters: [
			{ fieldtype: "Select", fieldname: "scope", label: __("Belongs To"), options: [{ value: "", label: __("Anyone") }, ...choices.scope] },
			{ fieldtype: "Select", fieldname: "kind", label: __("Kind of Answer"), options: [{ value: "", label: __("Any kind") }, ...choices.kind] },
			// only for a survey that is asked in more than English
			...(languages.length
				? [{ fieldtype: "Select", fieldname: "ready_in", label: __("Translation"), options: [{ value: "", label: __("Any") }, ...languages] }]
				: []),
		],
		columns: ["question", "belongs_to", "translated_into"],
		get_query: () => library_query(frm, asked.length ? { already_asked: ["in", asked] } : {}),
		data_fields: sections.length
			? [{ fieldtype: "Select", fieldname: "section_code", label: __("Add to Section"), options: sections, default: last_section(frm) }]
			: [],
		primary_action_label: __("Add to Survey"),
		async action(names, { section_code }) {
			if (!names.length) {
				frappe.show_alert({ message: __("Tick the questions to add."), indicator: "orange" });
				return;
			}
			picker.dialog.hide();
			await add_library_questions(frm, names, section_code);
		},
	});
	picker.dialog.set_title(__("Add Questions From the Library"));
	picker.dialog.get_secondary_btn().addClass("hide");
}

async function add_library_questions(frm, names, section_code) {
	const { doctype } = frm.fields_dict.questions.grid;
	for (const question of names) {
		const rows = frm.doc.questions || [];
		const after = section_code && rows.filter((row) => row.section_code === section_code).pop();
		const row = frappe.model.add_child(frm.doc, doctype, "questions", after ? after.idx + 1 : undefined);
		row.section_code = section_code;
		await frm.script_manager.trigger("questions_add", doctype, row.name);
		await frappe.model.set_value(doctype, row.name, "question", question);
	}
	keep_dragged_order(frm, "questions");
	frm.refresh_field("questions");
	frm.scroll_to_field("questions");
	const message = names.length === 1 ? __("1 question added. Save the survey to keep it.") : __("{0} questions added. Save the survey to keep them.", [names.length]);
	frappe.show_alert({ message, indicator: "green" });
}

function last_section(frm) {
	const last = (frm.doc.questions || []).filter((row) => row.section_code).pop();
	const first = (frm.doc.sections || []).find((section) => section.section_title);
	return last?.section_code || first?.section_code || first?.section_title;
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
	// from the choices as they are typed
	const own_choices = () => {
		const typed = omniquery.own_choices({ options_json: value("options_json"), renamed_choices: row.renamed_choices });
		offer("stands_alone", typed.length ? typed : library_questions[value("question")]?.choices || []);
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
		own_choices();
	};

	earlier_questions();
	by_type();
	own_choices();
	library();
	const from_library = (frm.doc.questions || []).filter((other) => other.question && other.idx < row.idx);
	Promise.all(from_library.map((other) => library_question(other.question))).then(earlier_questions);
	on_change(fields.field_type, by_type);
	on_change(fields.question, library);
	on_change(fields.options_json, own_choices);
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
	const typed = omniquery.own_choices(row);
	if (typed.length) return typed;
	if (row.question) return library_questions[row.question]?.choices || [];
	return row.control_variant === "Switch" && CHOICE_TYPES.includes(row.field_type) ? omniquery.own_choices({ options_json: "Yes\nNo" }) : [];
}

// {name: a library question with its choices}, read once while the page is open
const library_questions = {};

async function library_question(name) {
	if (!library_questions[name]) {
		const { field_category, options_json, renamed_choices, options_set } = await frappe.db.get_doc("OmniQuery Question", name);
		const listed = !options_json && options_set ? await frappe.db.get_doc("OmniQuery Option Set", options_set) : null;
		const choices = listed
			? listed.options.map((option) => ({ label: option.label_text || option.option_code, value: option.option_code }))
			: omniquery.own_choices({ options_json, renamed_choices });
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
	frm.page.set_primary_action(__("Publish"), () => check_and_publish(frm));
}

function check_and_publish(frm) {
	const { languages = [], needs_surveyors } = frm.readiness || {};
	const untranslated = languages.filter((language) => language.missing);
	// neither holds a survey back: a text without a translation is asked in English
	const notes = untranslated.map(translation_state);
	if (needs_surveyors) notes.push(__("The project has no surveyors yet. You can add them after publishing."));
	const dialog = new frappe.ui.Dialog({
		title: __("Publish This Survey?"),
		primary_action_label: __("Publish"),
		primary_action() {
			dialog.hide();
			frm.save("Submit");
		},
	});
	if (untranslated.length) {
		dialog.set_secondary_action_label(__("Translate"));
		dialog.set_secondary_action(() => {
			dialog.hide();
			omniquery.translate_row(frm, { parentfield: "supported_languages", language: untranslated[0].code });
		});
	}
	dialog.$body.append(`
		<p>${__("Its questions stay as they are from then on. Later changes go in a new version.")}</p>
		${notes.length ? `<ul class="text-muted">${notes.map((note) => `<li>${frappe.utils.escape_html(note)}</li>`).join("")}</ul>` : ""}`);
	dialog.show();
}
