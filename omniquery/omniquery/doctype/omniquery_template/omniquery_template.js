frappe.ui.form.on("OmniQuery Template", {
	refresh: function(frm) {
		if (!frm.is_new()) {
			frm.add_custom_button(__("📱 Preview in Field App (PWA)"), function() {
				const pwaUrl = `/omniquery/${encodeURIComponent(frm.doc.name)}`;
				window.open(pwaUrl, "_blank");
			});
			frm.change_custom_button_type(__("📱 Preview in Field App (PWA)"), null, "primary");

			frm.add_custom_button(__("Export Responses (CSV)"), function() {
				const exportUrl = `/api/method/omniquery.api.export.export_flattened_responses?template_name=${encodeURIComponent(frm.doc.name)}`;
				window.open(exportUrl, "_blank");
			}, __("Actions"));

			frm.add_custom_button(__("🌐 Manage Translations"), function() {
				open_translation_manager_dialog(frm);
			}, __("Actions"));
		}
	}
});

function open_translation_manager_dialog(frm) {
	// 1. Fetch available languages and template schema
	frappe.call({
		method: "omniquery.api.survey.get_available_languages",
		args: { template_name: frm.doc.name },
		callback: function(r) {
			const allLangs = r.message || [];
			// Strictly non-English languages configured for this project / survey template
			const targetLangsList = allLangs.filter(l => (l.code || l.name) !== "en");

			const langOptions = targetLangsList.map(l => {
				const code = l.code || l.name || l.language;
				const label = l.label || l.language_name || code;
				return { label: `${label} (${code})`, value: code };
			});

			const defaultLang = targetLangsList.find(l => l.is_default)?.code
				|| (langOptions.length ? langOptions[0].value : "hi");

			const d = new frappe.ui.Dialog({
				title: __("🌐 Field-Level Translations: {0}", [frm.doc.title || frm.doc.name]),
				size: "large",
				fields: [
					{
						fieldtype: "Select",
						fieldname: "target_language",
						label: __("Target Language"),
						options: langOptions,
						default: defaultLang,
						reqd: 1,
						onchange: function() {
							load_translations_grid(d, frm.doc.name);
						}
					},
					{
						fieldtype: "HTML",
						fieldname: "translations_html"
					}
				],
				primary_action_label: __("Save Translations"),
				primary_action: function(values) {
					save_translations_from_dialog(d, frm);
				}
			});

			d.show();
			load_translations_grid(d, frm.doc.name);
		}
	});
}

function load_translations_grid(dialog, templateName) {
	const lang = dialog.get_value("target_language");
	if (!lang) return;

	dialog.get_field("translations_html").$wrapper.html(`
		<div class="text-center p-4 text-muted">
			<div class="spinner-border spinner-border-sm text-primary" role="status"></div>
			<span class="ml-2">${__("Loading fields & translations from MariaDB tabTranslation...")}</span>
		</div>
	`);

	frappe.call({
		method: "omniquery.api.survey.get_translations",
		args: {
			template_name: templateName,
			language_code: lang
		},
		callback: function(res) {
			const data = res.message || {};
			const questions = data.questions || [];
			const sections = data.sections || [];
			const existingTr = data.translations || {};

			let html = `
				<div style="margin-bottom: 12px; padding: 10px 14px; background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; font-size: 11.5px; color: #166534;">
					<strong>🔒 ${__("Source Text Governance")}:</strong>
					${__("The English source definitions on the left represent the canonical survey master. Project Managers are empowered to translate vernacular phrasing for field agents, while English definitions remain locked here to safeguard historical analytics against semantic drift.")}
				</div>
				<div style="max-height: 480px; overflow-y: auto; padding: 4px;">
					<table class="table table-bordered table-sm table-hover" style="font-size: 12px; margin-bottom: 0;">
						<thead class="thead-light">
							<tr>
								<th style="width: 15%;">${__("Code / Type")}</th>
								<th style="width: 35%;">${__("English Source Text (Immutable)")}</th>
								<th style="width: 50%;">${__("Translated Text")} (${lang.toUpperCase()})</th>
							</tr>
						</thead>
						<tbody>
			`;

			// Sections rows
			if (sections.length > 0) {
				html += `<tr class="table-secondary"><th colspan="3"><strong>📁 ${__("Sections")}</strong></th></tr>`;
				sections.forEach(s => {
					const val = existingTr[s.title] || s.translated_title || "";
					html += `
						<tr>
							<td><code>${frappe.utils.escape_html(s.code)}</code><br><span class="text-muted small">${__("Section")}</span></td>
							<td><strong>${frappe.utils.escape_html(s.title)}</strong></td>
							<td>
								<input type="text" class="form-control form-control-sm translation-input"
									data-source="${frappe.utils.escape_html(s.title)}"
									data-context="${frappe.utils.escape_html(templateName)}"
									value="${frappe.utils.escape_html(val)}"
									placeholder="${__("Enter translation for section...")}">
							</td>
						</tr>
					`;
				});
			}

			// Questions rows
			if (questions.length > 0) {
				html += `<tr class="table-secondary"><th colspan="3"><strong>❓ ${__("Questions & Choices")}</strong></th></tr>`;
				questions.forEach(q => {
					const qVal = existingTr[q.label] || q.translated_label || "";
					let badgeClass = "badge-success";
					let statusLabel = `${q.scope || "Platform"} v${q.question_version || 1}`;
					if (q.docstatus === 0) {
						badgeClass = "badge-warning";
						statusLabel += ` (${__("Draft")}${q.amended_from ? " / Amended" : ""})`;
					} else {
						badgeClass = "badge-info";
					}

					html += `
						<tr>
							<td>
								<code>${frappe.utils.escape_html(q.code)}</code><br>
								<span class="badge badge-light">${frappe.utils.escape_html(q.field_type)}</span>
								<span class="badge ${badgeClass} ml-1" title="${__("Scope & Version")}">${frappe.utils.escape_html(statusLabel)}</span>
							</td>
							<td><strong>${frappe.utils.escape_html(q.label)}</strong></td>
							<td>
								<input type="text" class="form-control form-control-sm translation-input"
									data-source="${frappe.utils.escape_html(q.label)}"
									data-context="${frappe.utils.escape_html(q.code)}"
									value="${frappe.utils.escape_html(qVal)}"
									placeholder="${__("Enter question label translation...")}">
							</td>
						</tr>
					`;

					// Choice options if applicable
					if (q.options && Array.isArray(q.options) && q.options.length > 0) {
						q.options.forEach((opt, idx) => {
							const optText = String(opt);
							const optVal = existingTr[optText] || (q.translated_options && q.translated_options[idx]) || "";
							html += `
								<tr class="table-light">
									<td class="text-right text-muted small">↳ ${__("Option")}</td>
									<td class="text-muted small">${frappe.utils.escape_html(optText)}</td>
									<td>
										<input type="text" class="form-control form-control-sm translation-input"
											data-source="${frappe.utils.escape_html(optText)}"
											data-context="${frappe.utils.escape_html(q.code)}"
											value="${frappe.utils.escape_html(optVal)}"
											placeholder="${__("Translate option...")}">
									</td>
								</tr>
							`;
						});
					}
				});
			}

			html += `
						</tbody>
					</table>
				</div>
			`;

			dialog.get_field("translations_html").$wrapper.html(html);
		}
	});
}

function save_translations_from_dialog(dialog, frm) {
	const lang = dialog.get_value("target_language");
	const inputs = dialog.get_field("translations_html").$wrapper.find(".translation-input");
	const translations = [];

	inputs.each(function() {
		const $el = $(this);
		const source = $el.data("source");
		const context = $el.data("context") || "";
		const translated = ($el.val() || "").trim();
		if (source && translated) {
			translations.push({
				source_text: source,
				translated_text: translated,
				context: context
			});
		}
	});

	if (translations.length === 0) {
		frappe.msgprint(__("No translations entered. Please fill in translated fields before saving."));
		return;
	}

	frappe.call({
		method: "omniquery.api.survey.save_template_field_translations",
		args: {
			template_name: frm.doc.name,
			language_code: lang,
			translations: translations
		},
		freeze: true,
		freeze_message: __("Updating tabTranslation and recompiling schema dictionary..."),
		callback: function(res) {
			if (res.message && res.message.success) {
				frappe.show_alert({
					message: __("✓ Successfully saved {0} translations for {1} in tabTranslation!", [res.message.updated_count, lang.toUpperCase()]),
					indicator: "green"
				});
				dialog.hide();
				frm.reload_doc();
			}
		}
	});
}
