// What people answered, question by question. services/results.py does the counting; this page only shows it.
// Desk runs a page's script in the global scope, so the braces keep these names out of it.
{
	frappe.pages["omniquery-analytics"].on_page_load = function (wrapper) {
		const page = frappe.ui.make_app_page({
			parent: wrapper,
			title: __("Results"),
			single_column: true,
		});
		wrapper.results = new SurveyResults(page);
	};

	frappe.pages["omniquery-analytics"].on_page_show = function (wrapper) {
		wrapper.results.show();
	};

	const escape = (text) => frappe.utils.escape_html(String(text ?? ""));

	// up to two decimals, and no zeros after the last one that counts
	const number = (value) =>
		format_number(value, null, (String(flt(value, 2)).split(".")[1] || "").length);

	const bar_label = (row) => {
		if (row.label !== undefined) return escape(row.label);
		if (row.below) return __("{0} to below {1}", [number(row.from), number(row.to)]);
		return number(row.from);
	};

	const STATUSES = ["Submitted", "Supervisor Verified", "Approved", "Audit Flagged", "Rejected"];

	class SurveyResults {
		constructor(page) {
			this.page = page;
			this.$body = $('<div class="omniquery-results" aria-live="polite"></div>').appendTo(
				page.main
			);
			const refresh = () => this.refresh();
			this.fields = {
				project: this.add_field("Select", "project", __("Project"), () =>
					this.pick_project()
				),
				survey: this.add_field("Select", "survey", __("Survey"), refresh),
				status: this.add_field("Select", "status", __("Status"), refresh),
				from_date: this.add_field("Date", "from_date", __("From Date"), refresh),
				to_date: this.add_field("Date", "to_date", __("To Date"), refresh),
				with_earlier: this.add_field(
					"Check",
					"with_earlier",
					__("With earlier versions"),
					refresh
				),
			};
			this.fields.with_earlier.set_input(1);
			this.fields.with_earlier.$wrapper.addClass("hidden");
			this.set_options("status", [
				{ value: "", label: __("All except rejected") },
				...STATUSES.map((status) => ({ value: status, label: __(status) })),
			]);
			page.set_secondary_action(__("Refresh"), () => this.show(), "refresh");
		}

		add_field(fieldtype, fieldname, label, change) {
			// setting a value from code also reports a change; only the person's own change reloads
			const field = this.page.add_field({
				fieldtype,
				fieldname,
				label,
				change: () => this.ready && change(),
			});
			// a filter shows its label only as a tooltip, which leaves the input without a name
			field.$input.attr("aria-label", label);
			return field;
		}

		set_options(fieldname, options, value = "") {
			const field = this.fields[fieldname];
			field.df.options = options;
			field.refresh();
			field.set_input(value);
		}

		value(fieldname) {
			return this.fields[fieldname].get_value() || "";
		}

		async show() {
			const asked = frappe.route_options || {};
			frappe.route_options = null;
			this.ready = false;
			this.surveys = await frappe.xcall("omniquery.api.results.get_surveys");
			const current = this.surveys.find(
				(s) => s.name === (asked.survey_template || this.value("survey"))
			);
			const projects = new Map(
				this.surveys
					.filter((s) => s.project)
					.map((s) => [s.project, s.project_name || s.project])
			);
			this.set_options(
				"project",
				[
					{ value: "", label: __("All projects") },
					...[...projects].map(([value, label]) => ({ value, label })),
				],
				current?.project || asked.project || this.value("project")
			);
			this.pick_project(current?.name);
		}

		pick_project(survey) {
			this.ready = false;
			const project = this.value("project");
			const surveys = this.surveys.filter((s) => !project || s.project === project);
			const options = surveys.map((s) => ({
				value: s.name,
				label: this.survey_label(s, surveys),
			}));
			this.set_options("survey", options, survey || surveys[0]?.name || "");
			this.ready = true;
			this.refresh();
		}

		// two versions of a survey, or the same survey in two projects, share a title
		survey_label(survey, surveys) {
			const twins = surveys.filter((s) => s.title === survey.title);
			if (twins.length === 1) return survey.title;
			const parts = [survey.title];
			if (new Set(twins.map((s) => s.project)).size > 1)
				parts.push(survey.project_name || survey.project);
			return `${parts.join(", ")} (v${survey.version})`;
		}

		async refresh() {
			const survey = this.value("survey");
			const request = (this.request = {});
			if (!survey) {
				this.page.clear_primary_action();
				this.page.clear_inner_toolbar();
				return this.message(
					__("No surveys to show yet"),
					__("Results appear here once a survey you can read is published.")
				);
			}
			const [status, from_date, to_date] = ["status", "from_date", "to_date"].map(
				(f) => this.value(f) || null
			);
			const project = this.surveys.find((s) => s.name === survey)?.project;
			const [results, team] = await Promise.all([
				frappe.xcall("omniquery.api.results.get_results", {
					survey_template: survey,
					status,
					from_date,
					to_date,
					with_earlier: this.value("with_earlier") || 0,
				}),
				project
					? frappe.xcall("omniquery.api.analytics.get_project_analytics", {
							project_id: project,
					  })
					: {},
			]);
			// a slower answer to an earlier choice must not replace this one
			if (request !== this.request) return;
			this.fields.with_earlier.$wrapper.toggleClass("hidden", !results.earlier_versions.length);
			this.counted = this.value("with_earlier")
				? [survey, ...results.earlier_versions]
				: [survey];
			this.render(survey, status, results, team.leaderboard || []);
		}

		render(survey, status, results, team) {
			if (results.can_export) {
				this.page.set_primary_action(__("Export"), () => this.export(survey), "download");
			} else {
				this.page.clear_primary_action();
			}
			this.page.clear_inner_toolbar();
			if (results.can_share)
				this.page.add_inner_button(__("Share Results"), () => this.share(survey));
			if (results.dashboard)
				this.page.add_inner_button(__("Shared Dashboard"), () =>
					frappe.set_route("dashboard-view", results.dashboard)
				);
			this.$body.html(this.totals(results.by_status));
			if (results.responses) {
				if (results.over_time.periods.length > 1) this.over_time(results.over_time);
				this.$body.append(this.questions(results));
			} else {
				this.$body.append(
					this.empty(__("No answers to show"), __("Try another survey, status or date."))
				);
			}
			this.$body.append(this.team(team));
		}

		// ticks what the project's dashboard and client report show of this survey
		async share(survey) {
			const items = await frappe.xcall("omniquery.api.dashboards.get_shareable", {
				survey_template: survey,
			});
			const dialog = new frappe.ui.Dialog({
				title: __("Share Results"),
				fields: [
					{
						fieldname: "items",
						fieldtype: "MultiCheck",
						label: __("Show on the project's dashboard and client report"),
						options: items,
						columns: 1,
						select_all: true,
						sort_options: false,
					},
					{
						fieldname: "note",
						fieldtype: "HTML",
						options: `<p class="text-muted small mb-0">${__(
							"Everyone in the project can open the dashboard. Small groups stay hidden, as set under Sharing in the project."
						)}</p>`,
					},
				],
				primary_action_label: __("Save"),
				primary_action: async () => {
					const dashboard = await frappe.xcall("omniquery.api.dashboards.share", {
						survey_template: survey,
						items: dialog.fields_dict.items.get_checked_options(),
					});
					dialog.hide();
					if (dashboard) return frappe.set_route("dashboard-view", dashboard);
					frappe.show_alert(__("Nothing of this project is shared now"));
					this.refresh();
				},
			});
			dialog.show();
		}

		// the statuses on screen: the one picked, or all except rejected
		statuses() {
			const picked = this.value("status");
			return picked ? [picked] : STATUSES.filter((s) => s !== "Rejected");
		}

		// the file holds the answers on screen
		export(survey) {
			const dates = ["from_date", "to_date"]
				.map((f) => [f, this.value(f)])
				.filter(([, value]) => value);
			const query = new URLSearchParams([
				["template_name", survey],
				["status", this.statuses().join(",")],
				["with_earlier", this.counted.length > 1 ? 1 : 0],
				...dates,
			]);
			window.open(`/api/method/omniquery.api.export.export_flattened_responses?${query}`);
		}

		totals(by_status) {
			const sum = (statuses) =>
				statuses.reduce((total, status) => total + (by_status[status] || 0), 0);
			const totals = [
				[__("Answers"), sum(STATUSES.filter((s) => s !== "Rejected"))],
				[__("To review"), sum(["Submitted", "Supervisor Verified"])],
				[__("Approved"), sum(["Approved"])],
				[__("Flagged"), sum(["Audit Flagged"])],
				[__("Rejected"), sum(["Rejected"])],
			].filter(([, count], i) => count || i < 3);
			return `<ul class="result-totals">${totals
				.map(
					([label, count]) =>
						`<li><div class="h3 mb-0">${number(
							count
						)}</div><div class="text-muted">${label}</div></li>`
				)
				.join("")}</ul>`;
		}

		over_time({ timegrain, periods }) {
			const [heading, format] = {
				Daily: [__("Answers per day"), frappe.datetime.str_to_user],
				Monthly: [__("Answers per month"), (date) => moment(date).format("MMM YYYY")],
				Yearly: [__("Answers per year"), (date) => date.slice(0, 4)],
			}[timegrain];
			const labels = periods.map(({ date }) => format(date));
			const values = periods.map(({ count }) => count);
			// the bars mean nothing to a screen reader, so it is given the numbers
			const spoken = labels.map((label, i) => `${label}: ${values[i]}`).filter((_, i) => values[i]);
			this.$body.append(
				`<h2>${heading}</h2><div class="result-days" role="img" aria-label="${escape(
					spoken.join(", ")
				)}"></div>`
			);
			new frappe.Chart(this.$body.find(".result-days")[0], {
				type: "bar",
				height: 180,
				colors: ["green"],
				axisOptions: { xIsSeries: 1, xAxisMode: "tick", shortenYAxisNumbers: 1 },
				data: { labels, datasets: [{ name: __("Answers"), values }] },
			});
		}

		questions(results) {
			const several = new Set(results.questions.map((q) => q.section)).size > 1;
			let section = null;
			const items = results.questions.map((question) => {
				const heading =
					several && question.section !== section
						? `<h2>${escape(question.section)}</h2>`
						: "";
				section = question.section;
				return heading + this.question(question);
			});
			return `<div class="mt-4">${items.join("")}</div>`;
		}

		question(question) {
			const many =
				question.kind === "choices" ? ` · ${__("People could choose more than one")}` : "";
			const answered =
				question.answered === null
					? __("Too few people answered to show this")
					: __("{0} of {1} answered", [number(question.answered), number(question.asked)]);
			return `<section class="result-question">
				<h3>${escape(question.label)}</h3>
				<div class="text-muted small">${answered}${many}</div>
				${
					question.answered
						? this.summary(question) +
						  this.bars(question) +
						  this.link(question)
						: ""
				}
			</section>`;
		}

		summary({ kind, average, median, lowest, highest, out_of, earliest, latest }) {
			if (kind === "date" && earliest) {
				const [first, last] = [earliest, latest].map((day) =>
					frappe.datetime.str_to_user(day)
				);
				return `<p class="mt-2 mb-0">${
					first === last ? first : __("{0} to {1}", [first, last])
				}</p>`;
			}
			if (average === undefined) return "";
			if (kind === "number" && lowest === undefined)
				return `<p class="mt-2 mb-0">${__(
					"Average {0}, middle value {1}",
					[average, median].map(number)
				)}</p>`;
			if (kind === "rating")
				return `<p class="mt-2 mb-0">${__("Average {0} out of {1}", [
					number(average),
					out_of,
				])}</p>`;
			return `<p class="mt-2 mb-0">${__(
				"Average {0}, middle value {1}, from {2} to {3}",
				[average, median, lowest, highest].map(number)
			)}</p>`;
		}

		bars({ bars, other, answered }) {
			if (!bars) return "";
			const rows = other ? [...bars, { label: __("Other"), count: other }] : bars;
			return `<ul>${rows
				.map((row) => {
					// a group too small to show to people outside the team
					if (row.count === null)
						return `<li class="result-bar result-bar-text"><span>${bar_label(
							row
						)}</span><span class="text-nowrap text-muted">${__("Not shown")}</span></li>`;
					const share = Math.round((row.count / answered) * 100);
					return `<li class="result-bar">
						<div class="result-bar-text"><span>${bar_label(row)}</span><span class="text-nowrap">${number(
						row.count
					)} <span class="text-muted">(${share}%)</span></span></div>
						<div class="progress" aria-hidden="true"><div class="progress-bar bg-success" style="width: ${share}%"></div></div>
					</li>`;
				})
				.join("")}</ul>`;
		}

		// written answers, tables and files are read one by one in the list
		link(question) {
			if (question.bars || question.earliest) return "";
			const [from, to] = [this.value("from_date"), this.value("to_date")];
			const between = [from || "2000-01-01", to || frappe.datetime.get_today()];
			const query = new URLSearchParams({
				survey_template: JSON.stringify(["in", this.counted]),
				survey_status: JSON.stringify(["in", this.statuses()]),
				...((from || to) && { captured_at_local: JSON.stringify(["Between", between]) }),
			});
			return `<a class="small" href="/desk/omniquery-response?${escape(
				query.toString()
			)}">${__("Read the answers")}</a>`;
		}

		team(rows) {
			if (!rows.length) return "";
			const cell = (value) => `<td class="text-right">${number(value)}</td>`;
			return `<h2>${__("Interviewers in this project")}</h2>
				<div class="table-responsive"><table class="table">
					<thead><tr>
						<th scope="col">${__("Interviewer")}</th>
						${[__("Answers"), __("Approved"), __("Flagged"), __("Approval")]
							.map((label) => `<th scope="col" class="text-right">${label}</th>`)
							.join("")}
					</tr></thead>
					<tbody>${rows
						.map(
							(row) => `<tr>
								<th scope="row" class="font-weight-normal">${escape(row.surveyor_name || __("Not recorded"))}</th>
								${cell(row.total_responses)}${cell(row.approved)}${cell(row.flagged)}
								<td class="text-right">${
									row.quality_score === null
										? __("Not reviewed yet")
										: `${number(row.quality_score)}%`
								}</td>
							</tr>`
						)
						.join("")}</tbody>
				</table></div>`;
		}

		message(title, detail) {
			this.$body.html(this.empty(title, detail));
		}

		empty(title, detail) {
			return `<div class="text-center text-muted p-5"><div class="h5">${title}</div><div>${detail}</div></div>`;
		}
	}
}
