# Changelog

All notable changes to **OmniQuery** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Added
- Photo and signature questions are answered in the app: a picture from the phone's camera or its pictures, and a signature drawn on the screen or typed. Pictures are kept on the device and sent after the interview. The response form and View Answers show them.
- Share results: tick questions on the Results page to put them on the project's dashboard, which everyone in the project can open, with a client report to print and an Excel file.
- A project's Sharing tab sets which answers are shared and the smallest group to show. Smaller groups are hidden on the dashboard, in the report and in the Excel file.
- The Surveys list shows each survey's answers, version, languages and who may answer, with one next step for the person looking and quick filters above it. The survey form starts with the same numbers.
- First steps on the home page for a new workspace, and inviting people by email.
- Translate a survey, a question or a choice list from its own form.
- Issue and pull request templates, with `scripts/check_pr.py` to check a description before it is opened.
- Limits for numbers and dates, and "Ask Only If", are plain fields on a survey's question. They were JSON before, and rules only JSON can say still work.
- A Translate button on every question, section and language. The window shows one of them at a time, saves it when you move on, and goes to the next one with a gap.
- The Translate window says how many texts are still shown in English.
- Interviews are named by the questions you tick, such as the person and the village.
- A published survey or a library question in use offers "Edit as New Version", and an old version links to the new one.
- The unit of a number, such as "litres", can be translated.
- Renaming a choice asks whether it is a new name or a new choice. A new name keeps the answers and translations, and Results and the export show one wording for all versions.
- "Choice That Stands Alone": ticking a choice such as "None" clears the others.
- Results and their export can read a survey together with the versions it replaced.
- The Languages tab and the publish check say how many texts are still in English. After publishing, the survey says if its project has no surveyors yet.
- The Questions list shows each question's words, choices, kind of answer, version, who can use it and which surveys ask it, with quick filters above it and one next step for the person looking.
- "Add From Library" in a survey that is still being written: search the published questions, tick several and choose their section. It stands beside "Add Survey Question", says whether a question belongs to the platform, the workspace, the project or this survey, and can show one kind of answer or only questions ready in a language.
- Who Can Answer asks with tick boxes, and people and roles are ticked by name. The list of people shows only when the survey is limited to some of the team.
- More quick filters above the lists of surveys, projects, questions, choice lists, workspaces, surveyors and reviews.
- A survey is in English unless a language is added to it or its project. Hindi is no longer offered where nobody wrote it.

### Changed
- An interview opens on its questions and answers, in plain words. Ticked choices and tables now read as text there, and a picture says whether it has arrived. IDs and the data as sent are in the last tab, Technical Details.
- Workspace managers and OmniQuery Managers can create choice lists.
- A library question's form is one page: the question, who can use it and how it is shown. Settings that nothing reads are hidden.
- A survey offers published library questions only, and not one it already asks.
- The sidebar and the setup forms use plain words and are grouped by task.
- "Collect Answers" in the sidebar and on the home page is now called "Field App".
- The survey form asks in the order the work is done: Details, Sections, Questions, Languages, Access. Technical fields come last.
- A question's form names the answer types in words people know and offers only the ways to show them that fit. One question can follow another without leaving the window.
- Results and the export show the words of a choice, not its stored code.
- What is translated in a survey stays in that survey. A library question stays the library question.
- Publishing names every question that is not ready, such as a choice question without choices.

### Fixed
- A question, section or choice put into other words no longer loses its translation in silence. After saving, a window shows the translation it had, to keep, correct or leave for later.
- Screen readers can read View Answers and the question before a draft is discarded.
- A draft is saved again after its surveyor's record was deleted. Before, every save failed and the phone kept trying without saying so (#163).
- An interview is credited to the person who sent it, or waits on the device. It could be credited to the Administrator.
- A surveyor taken off a project is told why an interview was not accepted and whom to ask.
- The home page says when an interview was not accepted and opens it. It used to say "All synced".
- An interview's location, or the reason there is none, is kept when the page reloads or the draft is opened again, and goes out with drafts sent in the background (#133).
- When the server refuses the surveys, breaks or ends the session, the app says which one it was. It used to look like a missing connection.
- An update no longer replaces the first workspace, project and survey with the app's own copies. A site's changes to them stay.
- Questions moved in a survey keep their new place after saving.
- A new version of a survey keeps the translations of its section titles, and a renamed choice list keeps its own.
- A language can be found by its English name.
- A number of 100 or more is no longer cut off on a phone, and one outside its limits no longer counts as answered.
- Progress leaves out questions that are not asked.
- A project manager can write a library question for their own project.
- An unfinished interview of a replaced version can be found on the start page and finished.
- The microphone message shows where it can be read, with its button to close it at the right.
- After sending, the interviewer is told whether the interview reached the server or is still on the device.
- Answers removed from an unfinished interview are removed on the server too, also when none are left.
- A table says "All items filled" only when every cell of every year has an answer, and one with every cell emptied no longer counts as answered.
- A year added to a table is still there when the interviewer comes back to it.
- A link to a replaced version of a survey opens the version in use. Interviews begun on the old version are still finished there.

### Planned & Architecture Specifications
* **🌊 Survey Versions (Frappe Native Submittable Amendment Lifecycle)**:
  * Published survey templates lock permanently (`docstatus = 1`) to eliminate mid-campaign schema drift.
  * Native submittable amendment lifecycle (`amended_from`) creates sequential versions (`SURV-TMPL-001-1`, `SURV-TMPL-001-2`) ensuring zero offline rejection.
* **🌍 4-Tier Scope Hierarchy & Reusable Option Sets**:
  * Question and Option Set scoping: `Platform`, `Workspace`, `Project`, `Survey`.
  * 100% Frappe Native Translations via `locale/*.csv` and `Translation` DocType (`frappe._()`).
  * Flexible per-survey mandatory configuration (`is_mandatory` on reference table).
* **🎛️ Pure-Configuration Field Type Taxonomy**:
  * Choice (Radio, Buttons, Switch, Chips, Rating with stars/faces/hearts and 0.5/1.0 steps, Combobox), Numerical (precision default 0), Temporal with calendar anchors, Duration, Geographic, Text Input, SubTables/Grids, and Media.
* **🎙️ Continuous Ambient Audio Interview Recording**:
  * Floating header controls (`[🎙️ Record | ⏸ Pause / ▶ Resume | ⏹ Stop]`) streaming low-bitrate Opus chunks (`.opus`/`.webm`) to IndexedDB with auto-stop on submit.
* **💾 Universal Multi-Format Disaster Recovery (Per-Survey & Bulk All-At-Once)**:
  * PWA recovery drawer with dual-scope extraction: **Per-Survey** or **Bulk Action All-At-Once** generating instant raw WAL JSON, XLSX, and Comprehensive Forensic ZIP bundles (WAL + XLSX + media + console logs + device telemetry).
* **📡 Continuous In-Flight Live Sync & Instant Error Beacon**:
  * Debounced partial sync stream (`sync_draft`) saving drafts to MariaDB for live supervisor monitoring.
  * Zero-latency error beacon (`navigator.sendBeacon`) logging to `OmniQuery Field Error Log`.
* **🔐 Raven-Style In-App SaaS Governance**:
  * 3 Global Frappe Roles (`OmniQuery Admin`, `OmniQuery Manager`, `OmniQuery User`).
  * In-app contextual memberships for `Project Admin` (technical lead), `Project Manager` (operations & continuous commenting), `Project Analyst` (data & insights), `Project Viewer` (executive observer), and `Project User` (field surveyor).

---

## [0.1.0] - 2026-09-29

### Added
* **📦 Rajivika Survey Fixtures & Benchmark Suite**:
  * Exported native Frappe fixtures (`1_omniquery_project.json`, `2_omniquery_template.json`) for the Rajivika SHG Women Entrepreneurs Study (9 sections, 101 questions, compiled SHA-256 schema).
  * Automated fixture synchronization on app install and migration (`after_install`, `after_migrate`) for seamless Frappe Cloud deployment.
  * Dedicated benchmark test suite (`test_rajivika_benchmark.py`) covering fixture integrity, section hierarchies, sub-50ms schema compilation, API responsiveness, and idempotent sync.
* **🛡️ Zero-Data-Loss Offline PWA**:
  * Persistent IndexedDB Write-Ahead Logging (WAL) powered by Dexie.js (`OmniQueryDB`).
  * Dedicated service worker (`sw.js`) pre-caching static assets for complete offline capability at `/omniquery`.
  * Offline submission queue with automatic background sync upon network reconnection.
  * Encrypted local JSON and CSV export/backup utilities.
* **🔁 Client-Side Idempotency & Atomic Ingestion**:
  * Cryptographic UUIDv4 idempotency tokens per submission preventing duplicate responses on flaky networks.
  * Atomic MariaDB savepoints (`sp_sync_<uuid>`) per submission in `omniquery.api.sync.batch_push`.
  * Deduplication audit log (`OmniQuery Sync Audit Log`) for caching and instant idempotent responses.
* **♿ WCAG 2.2 AA Accessible UI Controls**:
  * **Zero Native Browser Selects**: Created custom `FCombobox` (`f-combobox`) component replacing all native HTML `<select>` tags with accessible custom dropdowns and full keyboard navigation (<kbd>ArrowDown</kbd>, <kbd>ArrowUp</kbd>, <kbd>Enter</kbd>, <kbd>Space</kbd>, <kbd>Escape</kbd>).
  * **Roving Tabindex Range Controls**: Numeric slider pills implemented as a single tab group (`role="radiogroup"`, `role="radio"`, `tabindex="0"` on selected item) with <kbd>ArrowLeft</kbd> and <kbd>ArrowRight</kbd> stepping.
  * Non-interactive screen reader live announcement container (`#cv-live-region`).
* **🌐 Dynamic Multilingual Engine**:
  * Real-time client-side switching between English and Hindi with fallback dictionary.
* **📍 GIS & Field Telemetry**:
  * Capture of GPS latitude, longitude, accuracy radius, and local timestamp signatures.
* **🏛️ Frappe v16 Backend Core**:
  * 10 Normalized DocTypes under `OmniQuery` module.
  * Automatic JSON schema compilation and SHA-256 integrity verification on template save.
  * 100% Frappe native ORM queries without raw SQL.
* **🤝 Open-Source Community & Governance**:
  * MIT License with OmmNoMi Automation LLP copyright.
  * Comprehensive developer guides (`README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`).
  * GitHub Actions automated CI (`ci.yml`, `linter.yml`), Dependabot, and issue/PR templates.

### Changed
* Application, repository, module, and PWA route standardized to `omniquery` (`https://github.com/OmmNoMi/omniquery`).
* Official domain and contact email configured to `omniquery.ommnomi.com` and `omniquery@ommnomi.com`.
* Eliminated legacy `/pwa` web routes to prevent multi-tenant route collision.

---

<small>© 2026 OmmNoMi Automation LLP</small>
