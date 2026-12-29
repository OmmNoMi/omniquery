// The window where a survey, a library question or an option set is translated.
frappe.provide("omniquery");

omniquery.translate_survey = (frm) => {
	frappe.call({
		method: "omniquery.api.survey.get_available_languages",
		args: { template_name: frm.doc.name },
		callback: (r) => open_translation_dialog(frm, r.message || [], survey_wording(frm)),
	});
};

omniquery.translate_record = (frm) => {
	frappe.call({
		method: "omniquery.api.translations.get_languages",
		callback: (r) => open_translation_dialog(frm, r.message || [], record_wording(frm)),
	});
};

for (const doctype of ["OmniQuery Question", "OmniQuery Option Set"]) {
	frappe.ui.form.on(doctype, {
		refresh(frm) {
			if (frm.is_new()) return;
			// the form only knows the role's rights; the server also knows whose record this is
			if (!frm.get_docinfo()?.permissions?.write) {
				frm.disable_form();
				frm.set_intro(__("This is shared with every workspace. You can use it in your surveys, but not change it."), "blue");
				return;
			}
			frm.add_custom_button(__("Translate"), () => omniquery.translate_record(frm));
		},
		// saving sorts the rows by display_order, which would undo a drag
		options_move: keep_dragged_choices,
	});
}

frappe.ui.form.on("OmniQuery Option Item", { options_move: keep_dragged_choices });

function keep_dragged_choices(frm) {
	(frm.doc.options || []).forEach((row) => (row.display_order = row.idx));
	frm.dirty();
}

// how each kind of record reads and keeps its translations
function survey_wording(frm) {
	return {
		load: (language) => frappe.call("omniquery.api.survey.get_translations", {
			template_name: frm.doc.name, language_code: language,
		}).then((r) => translations_html(r.message || {}, frm.doc.name, language)),
		save: (language, translations) => frappe.call({
			method: "omniquery.api.survey.save_template_field_translations",
			args: { template_name: frm.doc.name, language_code: language, translations },
			freeze: true,
			freeze_message: __("Saving translations..."),
		}).then(() => __("Translations saved")),
	};
}

function record_wording(frm) {
	const record = { doctype: frm.doctype, name: frm.doc.name };
	return {
		load: (language) => frappe.call("omniquery.api.translations.get_wording", { ...record, language })
			.then((r) => wording_html(r.message, language)),
		save: (language, translations) => frappe.call({
			method: "omniquery.api.translations.save_wording",
			args: {
				...record,
				language,
				translations: Object.fromEntries(translations.map((t) => [t.source_text, t.translated_text])),
			},
			freeze: true,
			freeze_message: __("Saving translations..."),
		}).then((r) => __("Translations saved. Surveys updated: {0}", [r.message.surveys])),
	};
}

function open_translation_dialog(frm, available, wording) {
	// surveys are written in English, so there is nothing to translate into it
	const languages = available.filter((l) => l.code !== "en");
	if (!languages.length) {
		frappe.msgprint(__("Add a language to this survey or its project first."));
		return;
	}
	const dialog = new frappe.ui.Dialog({
		title: __("Translate {0}", [frm.doc[frm.meta.title_field] || frm.doc.name]),
		size: "large",
		fields: [
			{
				fieldtype: "Select",
				fieldname: "target_language",
				label: __("Language"),
				options: languages.map((l) => ({ label: `${l.label || l.code} (${l.code})`, value: l.code })),
				default: (languages.find((l) => l.is_default) || languages[0]).code,
				reqd: 1,
				onchange: () => change_translation_language(dialog, wording),
			},
			{ fieldtype: "HTML", fieldname: "translations_html" },
		],
		primary_action_label: __("Save Translations"),
		primary_action: () => save_translations(dialog, frm, wording),
	});
	dialog.show();
	change_translation_language(dialog, wording);
}

async function save_translations(dialog, frm, wording) {
	const translations = changed_translations(dialog);
	if (!translations.length) {
		frappe.show_alert({ message: __("Nothing has changed."), indicator: "blue" });
		return;
	}
	const message = await wording.save(dialog.shown_language, translations);
	frappe.show_alert({ message, indicator: "green" });
	dialog.hide();
	frm.reload_doc();
}

// typed text that is not saved yet is lost when another language loads, so ask first
function change_translation_language(dialog, wording) {
	const language = dialog.get_value("target_language");
	if (!language || language === dialog.shown_language) return;

	if (!changed_translations(dialog).length) {
		load_translations(dialog, wording, language);
		return;
	}
	frappe.confirm(
		__("You have translations that are not saved. Change the language and lose them?"),
		() => load_translations(dialog, wording, language),
		() => dialog.set_value("target_language", dialog.shown_language)
	);
}

async function load_translations(dialog, wording, language) {
	const wrapper = dialog.get_field("translations_html").$wrapper;
	dialog.shown_language = language;
	wrapper.html(`<p class="text-muted" role="status">${__("Loading...")}</p>`);
	const html = await wording.load(language);
	// a slower answer for a language the person has already left
	if (dialog.shown_language === language) wrapper.html(html);
}

// one labelled box per text; data-saved is what the site holds now, so only what changed is saved
function translation_fields(language, shared) {
	const escape = frappe.utils.escape_html;
	let count = 0;
	return (source, context, saved) => {
		const id = `omniquery-translation-${++count}`;
		const hint = !saved && shared[source] ? __("Now shows: {0}", [shared[source]]) : "";
		return `
			<div class="form-group">
				<label class="control-label" for="${id}">${escape(source)}</label>
				<input type="text" id="${id}" class="form-control translation-input" lang="${escape(language)}"
					data-source="${escape(source)}" data-context="${escape(context)}"
					data-saved="${escape(saved || "")}" value="${escape(saved || "")}"
					${hint ? `aria-describedby="${id}-hint"` : ""}>
				${hint ? `<p class="help-box small text-muted" id="${id}-hint">${escape(hint)}</p>` : ""}
			</div>`;
	};
}

function wording_html({ texts, surveys }, language) {
	if (!texts.length) return `<p class="text-muted">${__("There is nothing to translate yet.")}</p>`;
	const field = translation_fields(language, Object.fromEntries(texts.map((t) => [t.source_text, t.shared_text])));
	return `<p class="text-muted">${__("Every survey that uses this gets the translation. Surveys now: {0}", [surveys])}</p>
		${texts.map((t) => field(t.source_text, "", t.translated_text)).join("")}`;
}

function translations_html(data, template_name, language) {
	const escape = frappe.utils.escape_html;
	const field = translation_fields(language, data.shared_translations || {});

	const sections = (data.sections || []).filter(s => s.title);
	const questions = (data.questions || []).filter(q => q.label);
	if (!sections.length && !questions.length) {
		return `<p class="text-muted">${__("This survey has no sections or questions to translate yet.")}</p>`;
	}

	let html = `<p class="text-muted">${__("The English text stays as it is. Clear a translation to remove it.")}</p>`;
	if (sections.length) {
		html += `<h5>${__("Sections")}</h5>`;
		html += sections.map(s => field(s.title, template_name, s.translated_title)).join("");
	}
	if (questions.length) {
		html += `<h5>${__("Questions and choices")}</h5>`;
		html += questions.map((q, i) => {
			const heading = `omniquery-translation-question-${i}`;
			const choices = (q.options || []).map((option, index) =>
				field(String(option), q.code, (q.translated_options || [])[index]));
			return `
				<div class="border-top pt-3" role="group" aria-labelledby="${heading}">
					<p class="small text-muted" id="${heading}">${escape(question_summary(q))}</p>
					${field(q.label, q.code, q.translated_label)}
					${choices.length ? `<div class="pl-4">${choices.join("")}</div>` : ""}
				</div>`;
		}).join("");
	}
	return html;
}

// which library question a row asks, or that it is only in this survey
function question_summary(q) {
	const parts = [q.code, __(q.field_type)];
	if (!q.question) {
		parts.push(__("Only in this survey"));
	} else {
		parts.push(__("{0} question, version {1}", [__(q.scope), q.question_version]));
		if (q.docstatus === 0) parts.push(__("Draft"));
	}
	return parts.join(" · ");
}

function changed_translations(dialog) {
	const wrapper = dialog.get_field("translations_html").$wrapper.get(0);
	return Array.from(wrapper.querySelectorAll(".translation-input"))
		.filter(input => input.value.trim() !== input.dataset.saved.trim())
		// dataset keeps a choice such as "1" as text; jQuery's .data() makes it a number
		.map(input => ({
			source_text: input.dataset.source,
			translated_text: input.value.trim(),
			context: input.dataset.context
		}));
}
