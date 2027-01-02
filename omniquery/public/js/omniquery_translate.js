// The window where a survey, a library question or an option set is translated.
frappe.provide("omniquery");

// The Translate button of a row in the survey form (see card_layouts.py): opens at that question, at the
// section titles, or in that language.
omniquery.translate_row = async (frm, row) => {
	const { parentfield, idx } = row;
	// what is translated is the saved wording, and saving replaces the row
	if (frm.is_dirty()) await frm.save();
	await omniquery.settle_translations(frm);
	// a language of the project has no row in the survey
	row = frm.doc[parentfield][idx - 1] || row;

	const languages = await frappe.xcall("omniquery.api.survey.get_available_languages", { template_name: frm.doc.name });
	open_translation_dialog(frm, languages || [], survey_wording(frm), {
		questions: { part: row.question_code },
		sections: { part: SECTION_TITLES, source: row.section_title },
		supported_languages: { language: row.language },
	}[parentfield]);
};

omniquery.translate_record = (frm) => {
	frappe.call({
		method: "omniquery.api.translations.get_languages",
		callback: (r) => open_translation_dialog(frm, r.message || [], record_wording(frm)),
	});
};

// The Translate button of a question's card. The list stays where it was and shows what is still missing.
omniquery.translate_card = (list, doc) => omniquery.translate_record({
	doctype: list.doctype,
	doc,
	meta: frappe.get_meta(list.doctype),
	reload_doc: () => list.refresh(),
});

// How each kind of record reads and keeps its translations. What is translated comes as parts, shown and
// saved one at a time: a survey's section titles, then each question with its choices.
function survey_wording(frm) {
	return {
		load: (language) => frappe.xcall("omniquery.api.survey.get_translations", {
			template_name: frm.doc.name, language_code: language,
		}).then((data) => survey_parts(data, frm.doc.name)),
		save: (language, translations) => frappe.xcall("omniquery.api.survey.save_template_field_translations", {
			template_name: frm.doc.name, language_code: language, translations,
		}).then(() => __("Translations saved")),
	};
}

function record_wording(frm) {
	const record = { doctype: frm.doctype, name: frm.doc.name };
	return {
		load: (language) => frappe.xcall("omniquery.api.translations.get_wording", { ...record, language })
			.then(({ texts, surveys }) => [{
				note: __("Every survey that uses this gets the translation. Surveys now: {0}", [surveys]),
				texts: texts.map((t) => ({ source: t.source_text, saved: t.translated_text, shared: t.shared_text })),
			}]),
		save: (language, translations) => frappe.xcall("omniquery.api.translations.save_wording", {
			...record,
			language,
			translations: Object.fromEntries(translations.map((t) => [t.source_text, t.translated_text])),
		}).then(({ surveys }) => __("Translations saved. Surveys updated: {0}", [surveys])),
	};
}

// A translation is found by the words it was made for, so a question put into other words shows English again.
// After such a save the author keeps the translation, corrects it, or leaves it for later (services/reworded_texts.py).
omniquery.settle_translations = (frm) => {
	const reworded = frm.doc.__onload?.reworded;
	if (reworded) {
		delete frm.doc.__onload.reworded;
		frm.translations_settled = ask_about_translations(frm, reworded);
	}
	return frm.translations_settled;
};

for (const doctype of ["OmniQuery Template", "OmniQuery Question"]) {
	frappe.ui.form.on(doctype, { after_save: (frm) => void omniquery.settle_translations(frm) });
}

function ask_about_translations(frm, reworded) {
	const escape = frappe.utils.escape_html;
	const wording = frm.doctype === "OmniQuery Template" ? survey_wording(frm) : record_wording(frm);
	const languages = [...new Set(reworded.map(({ language }) => language))].map((language) => [
		language,
		reworded.filter((text) => text.language === language),
	]);
	reworded.forEach((text, index) => (text.fieldname = `text_${index}`));

	return new Promise((resolve) => {
		const dialog = new frappe.ui.Dialog({
			title: __("Does the Translation Still Fit?"),
			fields: [
				{
					fieldtype: "HTML",
					options: `<p>${__("You changed the wording. Keep the translation as it is, or correct it here. An empty one shows English.")}</p>`,
				},
				...languages.flatMap(([, texts]) => [
					{ fieldtype: "Section Break", label: escape(texts[0].language_name) },
					...texts.map(({ fieldname, source_text, earlier, translated_text }) => ({
						fieldname,
						fieldtype: "Data",
						label: escape(source_text),
						description: __("Before: {0}", [escape(earlier)]),
						default: translated_text,
					})),
				]),
			],
			primary_action_label: __("Save Translation"),
			primary_action: async (values) => {
				dialog.disable_primary_action();
				try {
					for (const [language, texts] of languages) {
						const kept = texts
							.map((text) => ({ ...text, translated_text: (values[text.fieldname] || "").trim() }))
							.filter((text) => text.translated_text);
						if (kept.length) await wording.save(language, kept);
					}
				} catch {
					// Frappe has already said why; what was typed stays in its box
					dialog.enable_primary_action();
					return;
				}
				// how much is translated has changed
				await frm.reload_doc();
				dialog.hide();
			},
			secondary_action_label: __("Translate Later"),
			secondary_action: () => dialog.hide(),
			on_hide: resolve,
			// a box that is filled in already gets no focus by itself
			on_page_show: () => dialog.get_field(reworded[0].fieldname).$input.trigger("focus"),
		});
		// a translation may be longer than the 140 letters of a plain text field
		reworded.forEach(({ fieldname, language }) => dialog.get_field(fieldname).$input.attr("lang", language).removeAttr("maxlength"));
		dialog.show();
	});
}

const SECTION_TITLES = "section titles";

function survey_parts(data, template_name) {
	const shared = data.shared_translations || {};
	const text = (source, context, saved, is_choice) =>
		({ source: String(source), context, saved, is_choice, shared: shared[source] });

	const titles = (data.sections || []).filter((s) => s.title);
	const sections = {
		key: SECTION_TITLES,
		title: __("Sections"),
		texts: titles.flatMap((s) => [
			text(s.title, template_name, s.translated_title),
			...(s.description ? [text(s.description, template_name, s.translated_description, true)] : []),
		]),
	};
	const questions = (data.questions || []).filter((q) => q.label).map((q, i) => ({
		key: q.code,
		title: `${i + 1}. ${q.label}`,
		// whether the wording is shared matters before it is changed
		note: q.question && q.scope !== "Survey"
			? __("This question comes from the library. What you write here is only for this survey.") : "",
		texts: [
			text(q.label, q.code, q.translated_label),
			...(q.options || []).map((option, n) => text(option, q.code, q.translated_options?.[n], true)),
			...(q.unit ? [text(q.unit, q.code, q.translated_unit)] : []),
		],
	}));
	return [sections, ...questions].filter((part) => part.texts.length);
}

const is_missing = (text) => !text.saved && !text.shared;
const untranslated = (part) => part.texts.filter(is_missing).length;

// The next part that still misses something, starting over from the top, so three new questions in a long
// survey are three steps. A language that was complete is read through in order.
function next_part({ parts = [], part, had_gaps }) {
	const others = parts.map((_, i) => (part + 1 + i) % parts.length).slice(0, -1);
	const gap = others.find((i) => untranslated(parts[i]));
	return gap ?? (had_gaps || part + 1 >= parts.length ? undefined : part + 1);
}

// English alone is a finished survey; whoever wants another language is taken to where it is added
function offer_languages(frm) {
	if (frm.doc.docstatus !== 0) {
		frappe.msgprint(__("This survey is in English only. Add another language in a new version, or in its project."));
		return;
	}
	frappe.confirm(__("This survey is in English only. Do you want to ask it in another language too?"), () => {
		frm.scroll_to_field("supported_languages");
	});
}

function open_translation_dialog(frm, available, wording, start = {}) {
	// surveys are written in English, so there is nothing to translate into it
	const languages = available.filter((l) => l.code !== "en");
	if (!languages.length) {
		offer_languages(frm);
		return;
	}
	const dialog = new frappe.ui.Dialog({
		title: __("Translate {0}", [frm.doc[frm.meta.title_field] || frm.doc.name]),
		size: "large",
		// the box to write in gets the focus, not the language; a window takes it back while it opens
		no_focus: true,
		on_page_show: () => dialog.first_box?.focus(),
		// Enter goes to the next box, and saves in the last one
		no_submit_on_enter: true,
		fields: [
			{
				fieldtype: "Select",
				fieldname: "target_language",
				label: __("Language"),
				options: languages.map((l) => ({ label: l.label || l.code, value: l.code })),
				// from one question's button to the next, stay in the language being written
				default: (languages.find((l) => l.code === (start.language || frm.translating_into))
					|| languages.find((l) => l.is_default) || languages[0]).code,
				reqd: 1,
				onchange: () => change_translation_language(dialog),
			},
			{ fieldtype: "Column Break" },
			{
				fieldtype: "Select",
				fieldname: "part",
				label: __("Question"),
				hidden: 1,
				onchange: () => {
					const chosen = cint(dialog.get_value("part"));
					if (chosen !== dialog.part) go_to_part(dialog, chosen);
				},
			},
			{ fieldtype: "Section Break" },
			{ fieldtype: "HTML", fieldname: "translations_html" },
		],
		primary_action_label: __("Save"),
		primary_action: () => {
			const next = next_part(dialog);
			return next === undefined ? finish_translating(dialog) : step_to_part(dialog, next);
		},
		on_hide: async () => {
			frm.translating_into = dialog.shown_language;
			await save_part(dialog);
			if (dialog.has_saved) frm.reload_doc();
		},
	});
	dialog.wording = wording;
	dialog.start = start;
	dialog.get_field("translations_html").$wrapper.on("keydown", ".translation-input", (event) => {
		if (event.key !== "Enter" || event.originalEvent.isComposing) return;
		event.preventDefault();
		const boxes = translation_boxes(dialog);
		const next = boxes[boxes.indexOf(event.currentTarget) + 1];
		next ? next.focus() : dialog.get_primary_btn().trigger("click");
	});
	dialog.show();
	change_translation_language(dialog);
}

const translation_boxes = (dialog) =>
	Array.from(dialog.get_field("translations_html").$wrapper.get(0).querySelectorAll(".translation-input"));

// typed text that is not saved yet is lost when another language loads, so ask first
function change_translation_language(dialog) {
	const language = dialog.get_value("target_language");
	if (!language || language === dialog.shown_language) return;

	if (!changed_translations(dialog).length) {
		load_translations(dialog, language);
		return;
	}
	frappe.confirm(
		__("You have translations that are not saved. Change the language and lose them?"),
		() => load_translations(dialog, language),
		() => dialog.set_value("target_language", dialog.shown_language)
	);
}

async function load_translations(dialog, language) {
	const wrapper = dialog.get_field("translations_html").$wrapper;
	dialog.shown_language = language;
	dialog.parts = [];
	wrapper.html(`<p class="text-muted" role="status">${__("Loading...")}</p>`);
	const parts = await dialog.wording.load(language);
	// a slower answer for a language the person has already left
	if (dialog.shown_language !== language) return;

	dialog.parts = parts;
	dialog.had_gaps = parts.some(untranslated);
	if (!parts.some((part) => part.texts.length)) {
		wrapper.html(`<p class="text-muted">${__("There is nothing to translate yet.")}</p>`);
		return;
	}
	// at the row whose button was pressed, else where the last person stopped
	const { part, source } = dialog.start;
	dialog.start = {};
	const asked_for = parts.findIndex(({ key }) => key && key === part);
	const index = asked_for >= 0 ? asked_for : Math.max(parts.findIndex(untranslated), 0);
	show_part(dialog, index);
	// after a change of language, whoever changed it is still in that field
	if (dialog.first_box) return;
	dialog.first_box = box_to_write_in(dialog, source);
	dialog.first_box.focus();
}

// The one asked for, else the first that still misses something
function box_to_write_in(dialog, source) {
	const { texts } = dialog.parts[dialog.part];
	const text = texts.find((text) => text.source === source) || texts.find(is_missing);
	return translation_boxes(dialog)[Math.max(texts.indexOf(text), 0)];
}

// Leaving a part saves it, whichever way it is left. False when it could not be saved.
async function save_part(dialog) {
	const changed = changed_translations(dialog);
	if (!changed.length) return true;
	if (dialog.is_saving) return false;

	dialog.is_saving = true;
	try {
		const message = await dialog.wording.save(
			dialog.shown_language,
			changed.map(({ text, value }) => ({ source_text: text.source, translated_text: value, context: text.context }))
		);
		changed.forEach(({ text, value }) => (text.saved = value));
		dialog.has_saved = true;
		frappe.show_alert({ message, indicator: "green" });
		return true;
	} catch {
		// Frappe has already said why; what was typed stays in its box
		return false;
	} finally {
		dialog.is_saving = false;
	}
}

async function go_to_part(dialog, part) {
	const saved = await save_part(dialog);
	show_part_choice(dialog, saved ? part : dialog.part);
	if (saved) show_part(dialog, part);
}

// The buttons and Enter lead on to typing. The list does not: arrow keys in it change the question, and must stay there.
async function step_to_part(dialog, part) {
	await go_to_part(dialog, part);
	if (dialog.part === part) box_to_write_in(dialog).focus();
}

async function finish_translating(dialog) {
	if (await save_part(dialog)) dialog.hide();
}

function show_part_choice(dialog, part) {
	dialog.part = part;
	dialog.set_df_property("part", "options", dialog.parts.map(({ title, ...rest }, value) =>
		({ value, label: untranslated(rest) ? title : __("{0} (translated)", [title]) })));
	dialog.set_df_property("part", "hidden", dialog.parts.length < 2);
	dialog.set_value("part", part);
}

function show_part(dialog, index) {
	const { note, texts } = dialog.parts[index];
	const escape = frappe.utils.escape_html;
	const missing = dialog.parts.reduce((total, part) => total + untranslated(part), 0);
	show_part_choice(dialog, index);
	dialog.get_field("translations_html").$wrapper.html(`
		<p class="text-muted" role="status">
			${missing ? __("Texts still shown in English: {0}", [missing]) : __("Everything is translated.")}
		</p>
		${note ? `<p class="text-muted">${escape(note)}</p>` : ""}
		${texts.map((text) => translation_box(text, dialog.shown_language)).join("")}`);

	const is_last = next_part(dialog) === undefined;
	dialog.set_btn_label(dialog.get_primary_btn(), is_last ? __("Save and Close") : __("Save and Next"));
	if (index) {
		dialog.set_secondary_action_label(__("Previous"));
		dialog.set_secondary_action(() => step_to_part(dialog, dialog.part - 1));
	}
	dialog.get_secondary_btn().toggleClass("hide", !index);
}

function translation_box({ source, saved, shared, is_choice }, language) {
	const escape = frappe.utils.escape_html;
	const id = frappe.dom.get_unique_id();
	const hint = !saved && shared ? __("Now shows: {0}", [shared]) : "";
	return `
		<div class="form-group ${is_choice ? "pl-4" : ""}">
			<label class="control-label" for="${id}">${escape(source)}</label>
			<input type="text" id="${id}" class="form-control translation-input" lang="${escape(language)}"
				value="${escape(saved || "")}" ${hint ? `aria-describedby="${id}-hint"` : ""}>
			${hint ? `<p class="help-box small text-muted" id="${id}-hint">${escape(hint)}</p>` : ""}
		</div>`;
}

function changed_translations(dialog) {
	const texts = dialog.parts?.[dialog.part]?.texts || [];
	return translation_boxes(dialog)
		.map((box, i) => ({ text: texts[i], value: box.value.trim() }))
		.filter(({ text, value }) => text && value !== (text.saved || "").trim());
}
