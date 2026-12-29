frappe.ui.form.on("OmniQuery Template", {
	refresh: function(frm) {
		if (!frm.is_new()) {
			frm.add_custom_button(__("Preview in Field App (PWA)"), function() {
				const pwaUrl = `/omniquery/${encodeURIComponent(frm.doc.name)}`;
				window.open(pwaUrl, "_blank");
			});
			frm.change_custom_button_type(__("Preview in Field App (PWA)"), null, "primary");

			frm.add_custom_button(__("Results"), function() {
				frappe.set_route("omniquery-analytics", { survey_template: frm.doc.name });
			});

			frm.add_custom_button(__("Export Responses (CSV)"), function() {
				const exportUrl = `/api/method/omniquery.api.export.export_flattened_responses?template_name=${encodeURIComponent(frm.doc.name)}`;
				window.open(exportUrl, "_blank");
			}, __("Actions"));

			frm.add_custom_button(__("Manage Translations"), function() {
				open_translation_manager_dialog(frm);
			}, __("Actions"));
		}
	}
});

function open_translation_manager_dialog(frm) {
	frappe.call({
		method: "omniquery.api.survey.get_available_languages",
		args: { template_name: frm.doc.name },
		callback: function(r) {
			// surveys are written in English, so there is nothing to translate into it
			const languages = (r.message || []).filter(l => l.code !== "en");
			if (!languages.length) {
				frappe.msgprint(__("Add a language to this survey or its project first."));
				return;
			}

			const dialog = new frappe.ui.Dialog({
				title: __("Translate {0}", [frm.doc.title || frm.doc.name]),
				size: "large",
				fields: [
					{
						fieldtype: "Select",
						fieldname: "target_language",
						label: __("Language"),
						options: languages.map(l => ({ label: `${l.label || l.code} (${l.code})`, value: l.code })),
						default: (languages.find(l => l.is_default) || languages[0]).code,
						reqd: 1,
						onchange: () => change_translation_language(dialog, frm.doc.name)
					},
					{
						fieldtype: "HTML",
						fieldname: "translations_html"
					}
				],
				primary_action_label: __("Save Translations"),
				primary_action: () => save_translations_from_dialog(dialog, frm)
			});

			dialog.show();
			change_translation_language(dialog, frm.doc.name);
		}
	});
}

// typed text that is not saved yet is lost when another language loads, so ask first
function change_translation_language(dialog, template_name) {
	const language = dialog.get_value("target_language");
	if (!language || language === dialog.shown_language) return;

	if (!changed_translations(dialog).length) {
		load_translations(dialog, template_name, language);
		return;
	}
	frappe.confirm(
		__("You have translations that are not saved. Change the language and lose them?"),
		() => load_translations(dialog, template_name, language),
		() => dialog.set_value("target_language", dialog.shown_language)
	);
}

function load_translations(dialog, template_name, language) {
	const wrapper = dialog.get_field("translations_html").$wrapper;
	dialog.shown_language = language;
	wrapper.html(`<p class="text-muted" role="status">${__("Loading...")}</p>`);

	frappe.call({
		method: "omniquery.api.survey.get_translations",
		args: { template_name: template_name, language_code: language },
		callback: function(r) {
			// a slower answer for a language the person has already left
			if (dialog.shown_language !== language) return;
			wrapper.html(translations_html(r.message || {}, template_name, language));
		}
	});
}

function translations_html(data, template_name, language) {
	const escape = frappe.utils.escape_html;
	const shared = data.shared_translations || {};
	let count = 0;

	// data-saved is what the site holds now, so that only what the person changed is saved
	const field = (source, context, saved) => {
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

function save_translations_from_dialog(dialog, frm) {
	const translations = changed_translations(dialog);
	if (!translations.length) {
		frappe.show_alert({ message: __("Nothing has changed."), indicator: "blue" });
		return;
	}

	frappe.call({
		method: "omniquery.api.survey.save_template_field_translations",
		args: {
			template_name: frm.doc.name,
			language_code: dialog.shown_language,
			translations: translations
		},
		freeze: true,
		freeze_message: __("Saving translations..."),
		callback: function(r) {
			if (r.message && r.message.success) {
				frappe.show_alert({ message: __("Translations saved"), indicator: "green" });
				dialog.hide();
				frm.reload_doc();
			}
		}
	});
}
