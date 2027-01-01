# OmniQuery agent notes

Read CONTRIBUTING.md and ARCHITECTURE.md first. This file holds Frappe framework behavior that
cost real time to learn. Add to it when you learn something new.

## Form tables as OmniDesk cards

- `options` on a layout in `card_layouts.py` may name `group_rows_by`: the survey's questions stand
  under their sections. An OmniDesk without the field ignores it and shows one list.
- OmniDesk hides all of Frappe's table, its description included. Put anything extra in an HTML field of its own.
- `grid.update_docfield_property()` does not redraw the table. Call `frm.refresh_field(table)` after it.

## Frappe 16 Desk sidebar and desktop icon

- The app sidebar is a module-level `Sidebar` doc at `omniquery/omniquery/sidebar/omniquery/omniquery.json`.
  Frappe ignores flat `workspace_sidebar/*.json` files. The `Workspace Sidebar` doctype is an
  inert archive. It refuses writes outside migrate, so never write to it from install code.
  `frontend/test/guards/one_module_sidebar.test.js` makes sure only one sidebar file exists.
- `resolve_sidebar(shell, user)` shows each user only the items they can read, so the sidebar
  needs no role list of its own. A group whose links were all filtered out is not drawn. A `URL`
  link (Field App) cannot be filtered this way: everyone who sees the sidebar sees it.
- A group with `indent: 0` is a plain heading and its links keep their icons. With `indent: 1` Frappe
  hides the links' icons and gives the group a list icon. Every link needs `child: 1`.
- The groups follow a project's own order: Plan, Collect, Analyse, then Manage, which starts closed.
  `test_workspace_fixtures.py` holds the structure.
- Desktop icon visibility follows the icon's `roles` (Has Role) first. The Apps screen entry
  needs `has_permission` in `add_to_apps_screen`. Both use `DESK_APP_ROLES` from `permissions.py`.
- The Desktop Icon `link_to` is a Dynamic Link to the Workspace Sidebar archive. A fresh site has
  no archive row, so save it with `flags.ignore_links`, as Frappe does for its own icons.
- There are two icons, and Frappe allows each name once. "OmniQuery" (`desktop_icon/omniquery.json`)
  is the surveyor's and opens the PWA. "OmniQuery Office" (`desktop_icon/omniquery_office.json`)
  is for `DESK_APP_ROLES` and opens the Desk app. Edit the JSON files: `ensure_desktop_icons()`
  imports both on every migrate. It forces the import because Frappe skips a file older than the
  site's row.
- Two fields of the surveyor's icon look odd but are needed. A `Link` icon shows only to someone
  with a visible sidebar, and Frappe finds that sidebar through `link_to` (the workspace's module),
  so `link_to` stays "OmniQuery" even though `link_type` External makes the icon open `link`.
- Frappe has two Desktop pages (Desktop Settings > Desktop Page). "Desktop Icons" shows these icons.
  "Apps", the default, ignores them and shows one entry per app from the first `add_to_apps_screen`
  hook, so a surveyor sees no OmniQuery there.

## Lists as OmniDesk cards

`card_layouts.py` holds what each card shows; it is written to `Card View Setup` after every migrate, and
after OmniDesk is installed. Without OmniDesk nothing runs and Frappe's lists stay.

- A value the record does not hold (a total, a linked name) is a Template formula that names its own key.
  OmniDesk fills it through `row_values` in `public/js/omniquery_lists.js`, with one call per page to
  `api/card_details.py`. Count with `frappe.get_list`, so a card never counts what its
  reader cannot open.
- Do not put a link field on a card if a reader has no read right on what it points to. Frappe shows them
  the ID. Return the title from `card_details.py` for the records they may list.
- Hide a button with a format rule (`target: "action:<Label>"`, `style: "Hide"`). `hidden_condition`,
  `disabled_condition` and `roles` on Card View Action are stored and never used.
- A doctype's own `_list.js` runs before the files in `doctype_list_js` and assigns the whole settings
  object. Merge into it, `formatters` included.
- A button to another list is a URL Route, `/desk/<slug>?<field>={name}`.
- A project shows one next step. `_next_step` picks it from the project's stage and what the reader may do,
  and `PROJECT_STEPS` holds the button for each. A new step goes in both. Surveys work the same way, with
  `_survey_step` and `SURVEY_STEPS`.
- Look at a list as each role before calling it done. A badge or a step is a call to act, so show it only to
  who can act: a client may read "27 to review", but gets no orange badge and no Review button.
- One survey is one line of versions. A replaced version is not in use, so its unreviewed answers show on
  the version that replaced it.
- A layout takes at most 20 format rules, or migrate stops. Use one yes/empty value per button.
- The filters above the Projects list come from `get_project_filters`. Leave out one that finds nothing. For
  "on or before a date" use `between`: Frappe's `<=` also returns records without a date.

## Results: one place that counts

- `services/results.py` is the only place that counts or averages answers. A chart, report or AI tool calls it, and never reads Response Items itself.
- `value_numeric` is 0 for every answer that is not a number, because Frappe stores an empty Float as 0. Take a question's kind from the template and its number from `value_text`.
- Only totals leave it. A written answer, and a choice the survey does not offer, may hold a name, so they are counted and never returned.
- A survey with no project belongs to site-wide reviewers. `permitted_projects(None, ...)` means "every project I may read", so check that the survey has a project before calling it.
- Reading a survey (`user_has_template_permission`) and answering it (`user_can_fill_in`) are separate questions. A new project role has to be put in or left out of `COLLECT_PROJECT_ROLES`; a test fails until it is.
- Answers over time go through `_over_time`: an empty day counts 0, and long surveys switch to months or years. One wrong date must never draw thousands of bars.
- Desk keeps a page's script in `localStorage["_page:<name>"]`. After editing one, remove that key and reload, or you test the old script.
- In a browser spec, move an answer through review with the app's own `apply_response_workflow` and a reason. Frappe's `apply_workflow` is refused for Reject and Flag.
- Desk runs a page's script in the global scope. Keep its names inside a block, and use `const f = () => {}`: a `function` in a block still becomes global.

### A survey's versions, and choices that were renamed
- An answer stores the choice's value, never its wording. Renaming a choice keeps the value: `services/renamed_choices.py` turns the row's `renamed_choices` (new words to kept answer) into the schema's `options_translations["en"]`. Read a choice's words from there, never from the stored answer.
- `earlier_versions(survey)` walks `amended_from` and stops at another project. The newest wording wins, and questions or choices only an earlier version had are added.
- A question's `asked` counts only the interviews of versions that had it. Don't divide by all interviews.
- The survey lists send `replaces`, the earlier versions no longer in use. The app opens the version in use for a link to one (`versionInUse`), also offline. Only a saved draft opens an old version.
- Only people who may export read versions together. Everyone else reads one version at a time. Keep it so.

### Shared dashboards, the client report and Excel

- `services/shared_results.py` is what people outside the team see: it takes the counts from `results.py` and hides small groups. The chart source, the number card, the print format and Excel all read it. Never show them an unhidden count, and never say how large a hidden one is.
- Frappe leaves custom charts out of the Dashboard Chart list for everyone but its own managers. A project's people get them through the hooks in `workspace_access.py`.
- Dashboard and chart names cannot hold `<` or `>`, and Frappe puts a chart's name unescaped into a `title="…"`, so `"` goes too. It cuts a title at 40 or 60 characters; `omniquery_dashboard.js` puts the full one back.
- `frappe.set_route` writes every entry of `frappe.route_options` into the address as JSON. The print page needs a `frm`, so the one we pass points to itself, as a real form does, and is left out.
- The print page takes its format from `frm.meta.default_print_format`. After a browser reload it uses the site's default.
- A dashboard opened by its address is in no menu Frappe knows and lands in the first one. Use `frappe.app.sidebar.select_shell("OmniQuery")` and `refresh_dock()`. Routing to `/desk/omniquery/dashboard-view/…` instead loops, and no chart is drawn.
- `frappe.format_value` takes no `precision`. Use `fmt_money(value, precision=n)`.

## frappe-ui components and the browser

- A ref on a frappe-ui component holds the component, not its element. The fields expose `focus()`
  and `inputElement`; `Button` exposes nothing in 1.x (its old `rootRef` is gone, and `?.focus()` on
  it silently does nothing). Get an element with VueUse's `unrefElement(theRef)`, where you focus,
  compare or scroll. `frontend/src/components/__tests__/FocusThroughFrappeUI.spec.js` covers every place we
  focus one, and `frontend/test/guards/component_element_refs.test.js` bans `$el` and `rootRef`.
- `Button` has the sizes xs to lg only. `xl` and `2xl` were dropped in 1.x and now build a button with
  no height, padding or corners, without a warning. For a bigger touch target use `size="lg"` with
  our `button-xl` class (main.css); `frontend/test/guards/button_variants.test.js` checks the sizes.
- `TextInput` in 0.1.x decided its prefix/suffix padding once from `useSlots()`, not reactively. A
  `<template v-if #suffix>` that appears later gets no padding and the text runs under it. Always
  pass the slot and put the `v-if` on its content (upstream frappe-ui candidate);
  `frontend/test/guards/text_inputs.test.js` enforces it.
- frappe-ui 1.x `Dialog` focuses a descendant `[autofocus]` when it opens, else reka focuses the
  first tabbable (often the close button). Focus mode still does it the older way: watch the ref of
  the element you want (keyed, if it changes) and focus it there, once; never on a timer, which takes
  focus back from a user who has moved it (#120).
- `Dialog` looks for that `[autofocus]` one frame after opening and throws "root.querySelector is not
  a function" if the dialog has closed by then (upstream candidate). A spec that opens and closes a
  dialog waits a `requestAnimationFrame` in between.
- A timer that will move focus later (focus mode's 450 ms auto-advance) must be dropped when the
  user moves focus out of the area it belongs to: a `focusout` whose `relatedTarget` is outside
  it. Keep it on a `focusout` with no `relatedTarget`, which is a click on nothing or Chrome
  blurring a removed element (#120). Test "nothing takes focus back" on fake timers with
  `shouldAdvanceTime` and a long `advanceTimersByTimeAsync`, not a short real wait that a longer
  delay outlasts. Write component timers as VueUse `useTimeoutFn` (`{ immediate: false }`), which
  stops on unmount, not as a bare `setTimeout`. A component that stays mounted while hidden
  (focus mode in Survey.vue) must stop them when it hides too. Watch what actually shows it
  (focus mode's `dialogOpen`, not only `isOpen`), and stop a lock timer as well as the action's (#152).
  A frappe-ui `Dialog`'s leave transition still renders its body after `modelValue` turns false,
  so guard anything in it that reads state that may be gone by then. A test that only waits after
  an action misses a timer that starts on its own (`immediate: true`); also check that mounting
  alone moves nothing (#153).
- An index into a computed list (`focusQuestionIndex` into `activeQuestions`) goes stale when the
  list changes under it (Full Form, an answer showing or hiding questions). Follow the item by its
  code in a watcher, and give the UI's own state (`isFocusMode`) the empty-list case, so it never
  says a view is open that shows nothing (#154). A spec that mounts `useSurveyApp` waits for
  `isLoading` to go false first; its start can overwrite the survey the test set up.
- `saveDraftLocally` reads `activeSectionIndex` as it starts, so save after a section move, never
  before it, or the draft reopens on the section the surveyor left. A test of that must first wait
  for the answers' own 300 ms debounced save, which otherwise lands after the move and hides the
  bug. That debounce also outlives an unmounted test wrapper, and the late save lands in the next
  test. A spec that mounts App closes it with `closeApp` (`frontend/src/test/closeApp.js`), never
  a plain `unmount()` (#156); one that mounts `useSurveyApp` gives each test its own draft id (#155).
- "Where must the surveyor go?" has one rule, `isRequiredAndMissing` in useSurvey (required, shown
  by the answers, unanswered) plus any validation error. Validation and the go-to-question lookups
  share it; a lookup with its own copy sends Full Form to a hidden question that needs no answer.
  Cross-field rules are checked for the section's own questions only, as Next and Submit check the
  section, not the survey (#155). A rule lives in the row's `validation_rules` beside min/max
  (`compare_to`, `operator`, `message`, `message_hi`); `frontend/src/utils/answerComparison.js` is the one
  place the device reads it, and `omniquery/services/answer_comparisons.py` refuses on submit what
  the device could not check. Keep the two in step on what counts as a number: `NUMBER_TYPES` and
  the control variants in `frontend/src/utils/questionControl.js` against `NUMBER_FIELD_TYPES` / `NUMBER_CONTROL_VARIANTS` (#159).
- One field draws every answer. `questionControl(question)` in `frontend/src/utils/questionControl.js` decides
  the kind (money, number, choice, date and so on) and its settings, and `QuestionField.vue` draws it:
  on a card, or `compact` in a group's row and a matrix cell. A new question type is a kind there and
  its control in QuestionField, never a branch in a card. A card keeps what surrounds the field: the
  label, the error, and the keys that move between rows. `QuestionField.spec.js` runs every type on a
  card and in a group, so add a new type to its `TYPES`.
- A Date question's Validation Rules (JSON) take `{"default": "today", "max": "today"}`; `min` and
  `max` are "today" or a `YYYY-MM-DD` date. `frontend/src/utils/dateRules.js` is the one place the device
  reads them, and `date_rule_problem` in `answer_comparisons.py` refuses other values on submit.
  "today" is the device's own day, never `toISOString()`, which is yesterday until 5:30 in India.
  A date the app filled in is not an answer when deciding whether to save a draft
  (`surveyorAnswers`), or opening a survey would leave one behind.
- The compiled schema is built once, at template submit, so every `frappe._()` in
  `schema_compiler.py` (`label_translated`, `message_translated` and the rest) is in the
  submitter's language, not the surveyor's. `localise` in useTranslation is the one rule: the
  explicit `*_hi` field, then the schema's own wording in the survey's language (`*_translations`),
  then the messages the page brought for that language (keyed on the whole authored label, "Q4. Herd"
  not "Herd"), and the compiled text only in Hindi when those have nothing, so a Translation fixed later shows at once. Rule messages go through it too. Every
  template text a card shows (labels, section and group titles, a grid's rows, columns and cell
  choices) goes through useTranslation, never `.label_en` / `.section_title` / `.group_title`
  directly; `frontend/test/guards/compiled_translations_one_place.test.js` counts those reads per file.
  `splitQuestionNumber` in `frontend/src/utils/questionLayout.js` is the one splitter of "Q4." from a label;
  it does not strip a Devanagari letter prefix ("ख."). A published template cannot be edited, so a
  new submit-time check needs a patch that reports the templates it never saw (#159, #165, #168).
- A child table's rows come back in their row order (`idx`), not by any order field of ours.
  Template sections, template questions and Option Set options have an Order (`display_order`),
  so saving the template or Option Set puts the rows in Order and renumbers `idx`
  (`put_rows_in_display_order`). Desk, the compiler and the survey then agree. The device also
  puts every schema it opens through `inDisplayOrder`, since a template compiled before the fix
  keeps its saved order. One rule in `in_display_order` (Python) and `inDisplayOrder` (JS): Order
  first, row order breaking ties. A row with no Order, or a repeated Order 1 (Frappe's Int default
  on every new row), stays after the row above it. Change both together. Never read a stored
  `schema.questions` or `schema.sections` order as the asking order; the guard counts those reads.
  A draft finds its section again by `active_section_code`, not by position (#169, #171).
- That holds for `description_translated` too: show it through `getDescription` in useTranslation,
  which takes it only in Hindi and only when it differs from the English, else `__()`. Every card's
  description goes through it (#140).
- A question sits under a grid only when its `group_code` names a matrix question of its section:
  `parentGrid(question, sectionGrids)`, with `sectionGrids` from `gridsByCode` over every question
  of the section, hidden ones included. Never decide it from a label's shape ("a.", "b."), and never
  write it onto the template's questions inside a computed: the objects are shared, so the field
  goes stale everywhere else. A card's DOM id is `qc_<code>`, so a group whose `group_code` names a
  question of the section takes its own code instead (`layoutQuestions`). The grid card is
  `ParentGridCard`, sticky only in focus mode (#140; `frontend/test/guards/grid_parent_by_group_code.test.js`).
- Look an operator or any other user-supplied key up with `Object.hasOwn`, never `key in obj` or
  `obj[key]` alone: `constructor` and `toString` are on every object (#159).
- `scripts/run_mutation_tests.cjs` fails a mutant whose replacement equals its anchor. When a
  script edits mutant entries, check the diff of the entries it did not mean to touch too: a
  replace that hits more than one entry can silently turn an older mutant into a no-op (#151).
- Chrome blurs a focused element when it is removed from the DOM (a `focusout` with no
  `relatedTarget`); jsdom does not. Move focus somewhere that stays before filtering out the
  element that holds it, and assert that order in the test, since jsdom will not catch it.
- frappe-ui `Tabs` (reka-ui) brings the tablist, roving tabindex and arrow/Home/End keys, so
  never hand-roll a tablist. A left click selects on `mousedown`, not `click`. The tablist itself is
  the one tab stop and hands focus to the selected tab, so every tab starts at `tabindex="-1"`.
  Inactive panels stay in the DOM with `hidden`, so query `[role=tabpanel]:not([hidden])`. v-model
  is the tab's `value`. In 1.x the strip does not scroll, so tabs that don't fit are cut off, and
  arrow keys move focus without scrolling: `ProjectPage.vue` turns scrolling on and reveals the
  focused tab with `useRevealInPage()`. Its own ring sits on the tab's edge, where a scrolling strip
  clips it; main.css draws ours inside. It
  takes no `aria-label` for the tablist (an upstream frappe-ui candidate); `frontend/src/styles/main.css` rings `[role=tab]` and `[role=tabpanel]`,
  and `frontend/test/guards/focus_rings.test.js` checks it.
- `overflow-x: hidden` makes an element a scroll container (computed `overflow-y: auto`), and a
  sticky element sticks to its nearest one. `#app` and the App.vue shell had it, so nothing in the
  PWA ever stuck (#141). `#app` uses `overflow-x: clip`, with `hidden` back only under
  `@supports not (overflow-x: clip)` (Safari before 16), and nothing between it and a sticky
  element may scroll. `frontend/test/guards/sticky_ancestors.test.js` walks up from every sticky element
  through each file that renders it, the `<slot>`s it lands in included, reading each class's
  effect from the Tailwind build; `FocusModeModal` is exempt, since it sticks to its own scroll
  area. Never put overflow on html (`frontend/test/guards/scroll_lock.test.js`).
- The header's height is one variable, `--app-header-height` in `frontend/src/styles/main.css`. The header
  takes its height from it and every sticky element sits at `top-[var(--app-header-height)]`
  (#146; the guard checks both). html's `scroll-padding` keeps a focused or revealed element clear
  of the header and of the section footer, whose height `SectionCard` writes to
  `--app-footer-height`. A grouped or matrix card sets `--card-header-height` from its sticky
  header, and `[data-card-header] ~ *` takes it as `scroll-margin-top`. Bring an element into view
  with `useRevealInPage()`, which honours reduced motion, never a hand-measured `scrollBy`.
- Nothing may move the page between press and release: focus moves on press, so a row that comes on
  at blur, or a scroll on focus, slides the control away and the click is lost. Hide with `invisible`
  to keep the room, and scroll through `useRevealInPage()`, which waits for the release.
- frappe-ui's Tailwind preset replaces whole scales rather than extending them. `borderRadius`
  stops at `2xl`, `boxShadow` has no `xs`, `2xs` or `inner`, and a class from a missing step
  builds nothing, with no warning from Vite or ESLint. A utility of our own (`no-scrollbar`) goes in
  `@layer utilities` in `frontend/src/styles/main.css`, so variants such as `[&>[role=tablist]]:` reach it.
  `frontend/test/guards/template_classes.test.js` builds the CSS and fails on a template class nothing
  defines; its allowlist lists each file's dead classes by name and only shrinks (#145).
  `content.relative` in `tailwind.config.cjs` keeps the build from depending on the cwd.
- `getComputedStyle(input, "::-webkit-slider-thumb")` returns the input's own style, so a rule on a
  range thumb cannot be checked from JS; look at it on screen. Chrome drops a `::-moz-range-thumb`
  rule while parsing, so only the webkit one shows in `document.styleSheets`. A Tailwind variant
  like `[&_input::-webkit-slider-thumb]:opacity-0` does hide Chrome's default thumb (#21).
- To shrink a labelled control on a phone, keep the label in the DOM and hide it with
  `max-sm:sr-only` instead of `v-if`, and give the button an `aria-label` equal to the visible
  label, so screen readers and voice control get the same name at every width
  (`SurveyModeMenu`'s `compact` prop, PR #172). A test should check the class builds, since a
  missing variant builds nothing.
- A question with `depends_on_field` has choices grouped by its parent's answer. With the parent
  blank there are none, and an empty combobox reads "No matching options found", which looks like
  a failed search. Use `choicesWaitMessage` from `frontend/src/utils/cascadingOptions.js` in place of the
  choices: it names the parent ("Answer “District” (Q1) first…") from `questionsByCode`, which
  covers every section, since the parent is often in an earlier one.

## Home, Filled Forms and settings: one place for each thing

- A survey is drawn by `frontend/src/components/survey/SurveyCard.vue` on the home page and the project page.
  Change it there, not in the lists around it.
- `recordStatus()` and `matchesFilter()` in `frontend/src/utils/recordStatus.js` decide a record's state. The
  pill, the filters, their counts and the exports all read them; do not test `is_in_queue` or
  `synced` in a template.
- Files are saved through `frontend/src/utils/recordExport.js`, as blobs. A `data:` address ends at the first
  `#`, which cut exports short at an answer like "House #7".
- The home page always has one project selected, the one its card names. `ProjectHeaderCard` picks
  it when the saved one is gone, so the list below can never belong to another project.
- Say each fact and offer each action once per screen: the header has the queue button, so settings
  has no Sync Now; the card's pill says Needs review, so the text below gives only the reason.

## frappe-ui Dialog (reka-ui underneath)

- Put a `Dialog` inside another `Dialog` behind `v-if`. A closed one still has a container on the page;
  the outer one marks it `aria-hidden` when it opens, and it stays hidden after it opens itself, so a
  screen reader reads nothing in it. `test/guards/dialog_layer.test.js` checks this.
- Use frappe-ui `Dialog` for anything modal, not `BaseModal`. It traps focus, gives it back to
  the opener, locks scroll, and on Escape closes only the topmost of nested dialogs.
- It makes the dialog modal by putting `aria-hidden` on the rest of the page. It does not set
  `aria-modal`, so tests should check the background's `aria-hidden`.
- Give it a `DialogTitle` and a `DialogDescription` (imported from `reka-ui`) when you use the
  `#body` slot. Without the description reka logs a warning. `reka-ui` is a direct dependency
  for that reason.
- `update:modelValue` can fire more than once on close, so the close handler must be idempotent.
- For a confirm, pass `options: { title, message, actions: [{ label, variant, theme, onClick({ close }) }] }`.
  The Dialog renders the title and description itself, so it needs no `#body` slot. Don't use
  `window.confirm`: the copy guard fails on it.
- frappe-ui `toast.success/error/warning` renders only inside a `FrappeUIProvider`, which mounts
  the toast viewport. `App.vue` wraps its root in one. Without it, a toast call is silently lost.
- Escape: reka's dismissable layers listen on `window` in the bubble phase, and only the topmost
  layer reacts. So a handler inside a dialog that handles Escape itself (a field handing focus
  to its card) must `stopPropagation()`, and only when it actually did something, so the next
  Escape still reaches the dialog. `frontend/src/composables/useCardEscape.js` is that pattern; reuse it.
- For a menu of on/off settings, use reka's `DropdownMenuCheckboxItem` (see
  `SurveyModeMenu.vue`), not frappe-ui `Dropdown` options with `switch: true`. Those render a
  row that is not a menu item, so arrow keys skip it. A checkbox item has `role=menuitemcheckbox`
  with `aria-checked`, and `event.preventDefault()` in its `@select` keeps the menu open.
- A menu item that opens or closes a dialog must wait for the menu's `@close-auto-focus`, put
  focus on the trigger there, and then emit. If it emits on select, the dialog records the
  vanishing menu item as the place to return focus to, and focus falls to `<body>`.
- Never put `overflow` on `html` (or `:root`). It makes `html` the scroll container, and Dialog's
  scroll lock (`overflow: hidden` on `body`) then does nothing: the page scrolls behind the dialog.
  Check a scroll lock with real wheel scrolls; `window.scrollBy` scrolls even a locked page.
- frappe-ui teleports Dialog, Dropdown and Popover to `<body>` with no z-index. Anything in the app
  with a z-index paints above them unless it sits in an isolated layer: App.vue's root div is
  `isolate`. Keep it on that div, not `#app`; the toast viewport lives in `#app` beside it and
  must stay above dialogs.
- **OmniQuery Settings** has one home for each default: the doctype JSON. Python reads settings through
  `site_settings()` in `omniquery/site_settings.py`, which honours a saved 0. The field app gets its part from
  `field_app_settings()` in the page, saved with it for offline use, and reads it with `appSetting(name, fallback)`
  when it needs it, not at import. A new setting must do something (`test_site_settings.py` fails one nothing reads),
  and if it can delete or cut anything, a patch keeps sites in use as they were.
- **A workspace's own settings** sit on its Settings tab. The platform is a ceiling for recording: it must allow
  recording too, and the shorter limit counts. Quality limits come from `quality_limits(workspace)`, never from
  `site_settings()`, and use the workspace's own only while "Use Our Own Limits" is on. Recording rules reach the
  field app inside the survey (`schema.recording`), because one device can serve several workspaces and works
  offline. What belongs to the device (language, text size, location) or the server (file format, safety copies)
  stays with the platform. `test_workspace_settings.py` fails a setting nothing reads.
- **A virtual field that also has `fetch_from`** needs a property setter on its class: Frappe assigns the fetched
  value and fails without one. `TeamMember` in `team_member.py` has one that does nothing. `as_dict()` leaves a
  child row's virtual fields out when the row has no `parenttype`, so give it one in a test.
- A Single shows a field that was never saved as empty or off, and saving the form then stores that. So
  `save_missing_settings()` runs after every migrate and stores the defaults of new fields.
- The app's language and the survey's are two settings, and changing one never changes the other.
  `currentLang` / `setLanguage` / `__()` are the app: buttons, menus, messages. `surveyLang` /
  `setSurveyLanguage` / `surveyText()` are the survey: questions, choices, help text. Opening a
  survey that is not offered in the surveyor's language shows its default and changes neither
  choice. Put `v-bind="surveyTextAttrs"` on an element that shows survey wording, so a screen reader
  reads it in the right voice (WCAG 3.1.2).
- The app's own words come from `omniquery/locale/*.po` and nowhere else. The page brings every
  language that has a file there, so a new app language is one new `.po`. After adding a `__()`
  string: `bench generate-pot-file --app omniquery`, `bench update-po-files --app omniquery
  --locale hi`, write the Hindi, `bench build --app omniquery`. `frontend/test/guards/hindi_messages.test.js`
  fails on a message without Hindi. Outside a component, mark a string with `markText()`
  (`frontend/src/utils/text.js`) and translate it where it is shown.
- frappe-ui `Dialog` has no full-screen size. Focus mode fills a phone's screen from `main.css`,
  reaching the dialog's content box and its padded wrapper through `:has(> [data-focus-mode])`
  under 640px. Keep `data-focus-mode` on the element passed to the `body` slot: it must be a direct
  child of `.dialog-content`, which FocusModeMobile.spec.js checks against a mounted dialog.
- Field surveyors use the survey on a phone. Every text field with a key handler sets
  `enterkeyhint` (`next`, or `done`/`search` for a picker's search box) so the keyboard's Enter key
  says what it does; `frontend/test/guards/enter_key_hint.test.js` fails on one that doesn't.
- `answered` means "this question is finished, move on". Emit it for a tap that completes an answer
  (a choice, a date picked), never from a field that is still being typed into: a grid emitted it on
  every cell once each row had a value and focus mode moved on mid-typing (#170). A grid moves on
  only on Enter in its last cell or Next.

## Theme

- The theme is VueUse `useColorMode` behind `useTheme()` in `frontend/src/utils/theme.js` (shared, held by
  App.vue). Its `.store` is the saved choice (`auto` = System), `.state` the resolved light/dark.
  Don't read or write the `omniquery_theme` key yourself, and don't toggle `.dark` anywhere but
  `applyTheme` (on `<html>`, with `data-theme` and the theme-color meta). The pre-paint script in
  `omniquery.html` must resolve System the same way (`thin_shell_boot.test.js` compares them).
- frappe-ui's colour palettes stop at 900. A `*-950` class compiles only for palettes
  `tailwind.config.cjs` extends from Tailwind (slate, emerald, amber, rose). For the others use
  frappe-ui's `surface-*`/`ink-*`/`outline-*` tokens, which follow `data-theme` with no `dark:` pair.

## frappe-ui focus rings and TextInput

- Every frappe-ui focus ring (Button, TextInput, Select, ...) is drawn in the `--outline-gray-3`
  token, which is #C7C7C7 in light mode and #424242 in dark mode: under 3:1, so it fails WCAG
  1.4.11. `frontend/src/styles/main.css` re-points the token on `:focus-visible` to emerald-600. Don't
  add ring or outline classes to frappe-ui components: in the built CSS frappe-ui's own
  `focus-visible:ring-outline-gray-3` comes later and wins, so they are dead code.
- In 1.x Buttons draw `--focus-outline-default` and its colour twins; main.css sets them all to the
  same green. Text fields clear their own outline and only darken the border, so main.css gives them
  the ring back. `frontend/test/guards/focus_rings.test.js` and `question_controls.spec.js` check both.
- A plain element that drops the outline uses `focus:outline-none focus-visible:ring-2
  focus-visible:ring-outline-gray-3`, so it gets the same ring. `frontend/test/guards/focus_rings.test.js`
  enforces both rules and checks the token's contrast.
- `TextInput` has `inheritAttrs: false`. `class` and `style` go on its wrapper `<div>`, and
  every other attribute (`aria-label`, `placeholder`) goes on the `<input>`. So focus classes on a
  `TextInput` do nothing, and border, background, padding, height and text classes draw a second
  box around frappe-ui's own input. Use its `size`/`variant` props (a survey answer is
  `size="lg" variant="outline"`), keep `class` to layout (width, margin, flex), and use the
  `#prefix`/`#suffix` slots. Focus it with `ref.value.focus()`.
  `frontend/test/guards/text_inputs.test.js` enforces it, with a shrinking per-file count.
- An icon-only frappe-ui `Button` takes its accessible name from `label`, which goes sr-only
  when the `#icon` slot is used. Put an icon and text together in `#prefix` plus `label`, not
  both in the default slot.
- Never name a frappe-ui `Button` with `aria-label`: Button binds `:aria-label="label"` after
  `v-bind="$attrs"`, so without a `label` prop the attribute is dropped and the button has no
  name at all. Use `:label` (it becomes the aria-label when the default slot holds the content).
  `frontend/test/guards/button_names.test.js` enforces it. Guards that inspect frappe-ui Buttons share
  `frontend/test/guards/frappeButtons.js` (Button elements under any import alias, `$attrs` wrappers).
- An in-app link that also has a real `href` uses `@click.left.exact.prevent`, not `@click.prevent`:
  a plain click stays in the SPA, while cmd/ctrl/shift-click and middle-click still open a tab.
- OmniQuery's UI is its own layer on top of frappe-ui: our F* components and our green look stay. Build
  on frappe-ui's controls, define a look once as a class in `frontend/src/styles/main.css` and apply it through a
  helper: `primaryButtonProps` (green, a card's main action) and `softButtonProps` (pale green) from
  `frontend/src/utils/brandButton.js`, `choiceButtonProps` for an answer choice.
  Cards are `.card`, `.inset-box` and `.tint-*`; a status pill is a Badge with `pillProps(tone)`; a
  question's card takes `questionCardClass(state)`; header buttons take `barButtonProps`.
  `frontend/test/guards/looks.test.js` fails on one written out by hand in a template.
- frappe-ui's text sizes set a weight too: write `font-bold sm:text-lg sm:font-bold`, or a wide screen
  shows the heading in regular weight.
- Don't run `run-tests` and `run-ui-tests` on one site at the same time: both insert records, and they fail
  with `QueryDeadlockError` on `tabseries`.
- `@apply bg-white` copies every rule that mentions `.bg-white`, `!important` ones too. Write a dark-mode
  fix for a utility as `html.dark [class~="bg-white"]`, or it also overrides our own looks.
- `Button` defaults to `variant: 'subtle'`, `theme: 'gray'`, whose `bg-surface-gray-2` and
  `text-ink-gray-8` win over custom `bg-*`/`text-*` classes. Pick the look with `variant`
  (solid, subtle, outline, ghost), `size` and the `icon`/`iconLeft`/`iconRight` props, not colour classes.
- Keep `theme="gray"`. The green buttons are our own look, not frappe-ui's green theme. Solid red is
  fine for destructive actions. For an
  answer choice use `choiceButtonProps(selected)` from `frontend/src/utils/choiceButton.js`: an outline gray
  Button, plus the `choice-selected` class when selected, a pale green card with dark green text
  and a thick green edge set in `frontend/src/styles/main.css` for light and dark mode (solid gray was too
  heavy on a phone, a light gray fill too faint outdoors). Draw anything inside a choice in
  `currentColor`. `frontend/test/guards/button_variants.test.js` enforces both and checks the contrast.
- Button wraps its default slot in `span.truncate`, so a badge plus text in that slot stacks and
  long text is cut off. Put the badge in `#prefix` and give the text `whitespace-normal`. Layout
  overrides need `!` (`!h-auto`, `!justify-start`): Button's own `h-7`/`justify-center` come later.
- A segmented "pick one" control is frappe-ui `TabButtons` (`:options="[{ label, value, iconLeft }]"`,
  v-model); label it with `aria-labelledby` pointing at its visible heading.
- A panel that is dark in both app themes (focus mode) sets `data-theme="dark"` on its own strips:
  frappe-ui's tokens are CSS variables under `[data-theme=dark]`, so Buttons inside take their
  dark look. Leave the part that follows the page theme outside it.
- `frontend/test/guards/no_raw_controls.test.js` matches `<button` anywhere in a file, comments included.
  Write "the button element" in comments.
- For imports in a guard, use `namedImports(source, module)` from `frontend/test/guards/sourceFiles.js`.
  It parses with `vue/compiler-sfc`, so aliases (`TextInput as Field`) resolve to the export.
- A group of answer choices names itself with `aria-labelledby` pointing at the question's label,
  not a second `aria-label` (`aria-labelledby` wins, so the other is dead text that drifts), and
  marks the label's `*` `aria-hidden`. ARIA 1.2 allows `aria-required`, `aria-invalid` and
  `aria-errormessage` on a `radiogroup` but not on a `group` (a multi-select), so a group says
  "Required" and its error through `aria-describedby`. `choiceGroupState()` in
  `frontend/src/utils/choiceGroup.js` returns the right set for either; `frontend/test/guards/choice_group_names.test.js`
  checks every group is named once. In Vue 3 an aria attribute bound to `false` renders as
  `"false"`, not removed, which is what `aria-required` and `aria-invalid` want.
- An unanswered required question is marked with `REQUIRED_ERROR` from
  `frontend/src/utils/requiredMessage.js`; the card turns it into "District चुनें" / "Enter {0}" with
  `errorText()`, chosen by the control it draws, never by the label or the message text. Any other
  error is shown as it is. `useSurveyApp.setResponse` drops the changed question's own error, so a
  card never shows an error and Answered together; clear errors there, not in a view (#23).

## Document hooks

- Set a field derived from the document (like Response `title`) in `validate`. A save that
  submits a draft runs `validate` and `before_submit`, not `before_save`, so a value set in
  `before_save` goes stale when sync submits a live draft. Validate does not run on update
  after submit either; use `before_update_after_submit` for those saves.
- A rule that both the field app and the server enforce lives once on each side and is keyed on
  the template question's `field_type`, never on its code or label. Phone numbers (#22) are
  `frontend/src/utils/phone.js` and `omniquery/services/phone.py`. Change them together, and check answers
  in the Response's `validate` (submitted rows only) so sync, Desk, Data Import and the API all
  get the rule, not in `batch_push`.

## Jinja and the portal page

- Frappe's Jinja has no autoescape. Anything a user can type (names, titles) that goes into the
  page needs `|e` in HTML and `|tojson` inside a `<script>`; a plain `"{{ x }}"` in a script
  lets a `"` or `</script>` in the value break out. This covers values from the URL too (the
  deep-link IDs) and the `<title>`. `|tojson` writes the quotes itself, so never wrap it in
  quotes; `frontend/test/guards/shell_script_escaping.test.js` enforces both rules.
- Addresses are vue-router's (`frontend/src/router.js`): catalog, project and survey. Open a page with
  `openRoute` in `useSurveyApp`. The first page comes from `bootRoute`: `initial_survey_id` and
  `initial_project_id` describe that page only, and the service worker's offline shell boots none, so
  there the path decides. A new address also needs its place in `www/omniquery.py`.
- Next in a survey adds a history entry with the same address, so the browser's Back returns to the
  section before; Previous goes back over it. vue-router skips a push to the address it is on, so that
  push has `force: true`. Keep our keys in `history.state` with `keepPlace`, which adds to vue-router's
  own and never replaces them. `history.listen` hears Back and Forward only, not the app's own pushes.
- Change section through `goToNextSection`/`goToPreviousSection` in `useSurveyApp`, not
  `nextSection`/`prevSection` alone: `showSectionStart` does the one scroll and puts focus on the
  section's first question. Those entries set `history.scrollRestoration = "manual"`, or Chrome scrolls
  back to the old place after the focus lands; happy-dom doesn't, so `survey_sections.spec.js` checks it
  in a browser.
- Never start a smooth scroll that an instant one will cancel: Chrome can still draw a frame of it
  afterwards, which left a section a few pixels down. Focus with `focusInPlace` (`useRevealInPage.js`)
  where the page has already been scrolled, so the card's own reveal stays quiet.
- Format a date or time with `dateLocale` from `useTranslation`. `undefined` or `[]` as the locale means
  the phone's language, not the app's; `hindi_messages.test.js` fails on it.
- **One Tab stop per row.** In a group or matrix, a row's − and + are `tabindex="-1"` and named after the row;
  Up/Down move between rows and Enter emits `next`. Keep every row a stop: a phone's number keypad has no
  Enter, and its next arrow skips `tabindex="-1"`. Emit `answered` only for a finished choice, never per keystroke.
- **A card with something to choose before its first field** (a matrix's years) marks that control
  `data-card-entry`. Enter from the question before, a new section and focus mode all land there, and Enter on
  it goes to the first field. The years and Add Instance are one Tab stop, with Left/Right through them all. `survey_table_keys.spec.js` checks it in a browser.
- **Number boxes and the wheel.** One rule in `main.css` stops scrolling from changing any `type="number"` box, so
  don't add `@wheel` handlers. OmniQuery Settings > Scrolling Changes Numbers turns it off through
  `data-scroll-changes-numbers` on `<html>`. Boxes with − and + also step on Left/Right (`stepOfKey` in `numberStep.js`).
  A new number box also needs `@keydown.up.prevent` and `@keydown.down.prevent`, or the browser changes the number.
- `frappe.render_template` refuses a template *string* containing `.__` ("Illegal template"),
  which the page has. In tests render it by path instead:
  `frappe.render_template("omniquery/www/omniquery.html", ctx)`.
  That file is build output, like `omniquery/public/frontend/`; edit `frontend/index.html`, then
  `bench build --app omniquery`. Vite parses the page as HTML, so Jinja may fill an attribute
  (`x="{{ y | e }}"`) but a `{% if %}` inside a tag stops the build.
- **Offline.** `get_service_worker` writes the built files' names into `sw.js` and names the cache after its
  content, so every build is a new worker. Installing keeps all built files or fails, and the old worker stays.
  A page is served only when its own files are there; if not, the same person's saved page is.
  `serviceWorkerCache.spec.js` and `playwright/tests/offline.spec.js` cover it.
- frappe-ui's `call()` reads the CSRF token from `window.csrf_token`, not `window.frappe.csrf_token`.
- `frappe.utils.get_fullname` caches in `frappe.local.fullnames` for the request. A test that
  changes a user's name must clear that dict before reading it back.

## Tests

- After `frappe.set_user` inside a test, also call `frappe.local.request_cache.clear()`. Frappe
  request-caches values like the permitted workspaces, and a test switches users inside one
  request, so the second user would otherwise see the first user's results.
- In developer mode, `frappe.delete_doc` on a standard doc (Desktop Icon, Workspace) also
  deletes its shipped JSON file. To remove one in a test, use `frappe.db.delete` and delete the
  child rows too.
- When you change a shipped doctype or fixture JSON, bump its `modified` so migrate syncs it.
- `batch_push` and `sync_draft` call `frappe.db.commit()`, so the test class's rollback cannot
  undo what they wrote. A test that calls them deletes its rows in `tearDown`/`tearDownClass` and
  commits that delete; an uncommitted delete is rolled back with the test and the rows stay.
- Response names are UUIDv4 keys (#25), so no name prefix finds a test's rows. Give each test
  class its own template and clean up with `tests/utils.sync_records_of(template)`. Make keys with
  `services/idempotency.new_key()`; the Response refuses any other key outside `OQS-`/`WAL-`.
- `yarn test` runs ESLint over `frontend/src/` (`frontend/test/guards/eslint.test.js`, rules in `frontend/eslint.config.js`;
  `yarn lint` runs it alone). `no-undef` finds a name used without an import, and `no-empty` an
  empty block. A catch that means to ignore an error says why in a comment, which `no-empty`
  accepts; one that hides a real failure logs it or shows a toast. The repo's `.eslintrc` is the
  Frappe boilerplate for Desk JS and does not cover the PWA.
- `frontend/src/test/setup.js` swaps in Node's `Blob` so fake-indexeddb can clone recordings, and a blob
  read back from it is a Node Blob, which happy-dom's `FileReader` refuses. The setup converts it
  for `readAsDataURL`. Without that, an audio test only passes when upload code ignores the error.
- `frappe.delete_doc(..., force=True)` skips the link check, so a test that deletes a template
  under a Response leaves an orphan Response behind, and cancelling a submitted template then
  fails on it. Clean up a test project's Responses by `project`, before its templates.
- vitest 3.2.7: `mockReset()` or `mockClear()` followed by `mockRejectedValue` (or an async
  throw) fails the test even when the code catches the rejection. Don't reset such a mock in
  `beforeEach`; give each test a fresh mock (`vi.stubGlobal("fetch", vi.fn().mockRejectedValue(...))`).
- Copy to the clipboard with `copyText()` from `frontend/src/utils/copyText.js`. It throws when the browser
  refuses, so catch it and show `toast.error`. Not VueUse 14's `useClipboard`: it reports a refused
  copy as copied (ESLint bans the import). The PWA has no `frappe.show_alert`; use frappe-ui `toast`.
- Browser tests are Playwright, run by `bench --site <site> run-ui-tests omniquery --headless`.
  Frappe 16 picks Playwright for an app that has a `playwright.config.*` (Cypress is deprecated
  there) and runs `frappe/node_modules/.bin/playwright test` in the app with `BASE_URL`,
  `ADMIN_PASSWORD` and `NODE_PATH=frappe/node_modules`. ESM imports ignore `NODE_PATH` and this
  app's package.json is `"type": "module"`, so the config is `playwright.config.cjs` and
  `playwright/package.json` sets `"type": "commonjs"`. Specs import `test`/`expect` from
  `../../../frappe/playwright/support/index.js`, which logs in `TEST_USER` (default
  `frappe@example.com`) with `ADMIN_PASSWORD`, so that user must exist on the site.
  `playwright/support/omniquery.js` makes and removes a spec's project and survey through Frappe's
  own Playwright `Api` and opens them, so a spec never hand-rolls `/api/resource` calls.
- happy-dom (17.6) has no browsing context: `history.back()` does nothing, and its
  `PopStateEvent` drops `state`. To test Back, record `pushState`/`replaceState`, stand in for
  `history.go` (vue-router's `back()` calls it) and dispatch an `Event("popstate")` with `state` defined
  on it, as `travel()` and `goBack()` in `frontend/src/__tests__/App.spec.js` do.
- A draft save is debounced, so one left over from an earlier App test can land after the next
  test's `db.responses.clear()`. The app then rightly resumes that draft. A test that needs a
  fresh survey opens one with no other test's draft (App.spec's Back test uses `OQS-WATER`).
- `scrollAndHighlightQuestion` focuses after a 100 ms delay, which hides calls made too early:
  by then the spinner has gone and the card exists. To test the timing of a focus, assert on the
  heading, which is focused straight away.
- A mutant must take the rule away, not just add code beside it. One that adds an early call and
  keeps the correct later one cannot fail, and reads as a weak test. Move or delete the call.
- frappe-ui `Dialog` (reka) already keeps focus inside the focus-mode dialog, so a page-level
  focus step needs no `isFocusMode` guard. Test the behaviour instead.
- The matrix card renders one layout: the table from `sm` up, the stacked cards below it, through
  `useScreenIsWide()` (#118). A spec must set the screen width it means with `fakeScreen` from
  `frontend/src/test/matchMedia.js`, never a matchMedia stub that answers every query the same, or a
  wrong breakpoint passes. A breakpoint that drives a layout belongs in one
  `createSharedComposable`: with one VueUse listener per component, the browser runs each change
  event in its own task, so components swap one after another and a scroll made by the first
  measures a page the rest have not changed yet.
- The built PWA strips Vue's devtools hooks (`__vueParentComponent`, `app._instance`), and
  `vite build --mode development` keeps them stripped too. To drive the session by hand in the
  browser, walk `document.getElementById("app")._vnode.component` and its `subTree` and read each
  instance's `provides` for the object with `activeSectionIndex`. That is a manual check only;
  never ship code that leans on it.
- A watcher that follows a list by an index must watch the list and the index together
  (`watch([list, index], ([l, i], [lOld, iOld]) => …)`). Watched apart, the old list is read with
  the new index, and a move made in the same change gets overridden (#154).
- `loadTemplate` sets `activeTemplate` twice: the cached copy, then the server's. A watcher on it
  that resets the surveyor's place must compare the template's name and skip the refresh (#154).

## Offline queue and IndexedDB

- Whether a question has an answer is `isAnswered()` from `frontend/src/utils/responsePayload.js`: 0 and
  false count, a blank string does not. A bare `!responses[code]` takes a 0 for no answer (#21);
  `frontend/test/guards/answered_check.test.js` bans it and any copy of the check.
- A response's `synced` is stored as `SYNCED` (1) or `NOT_SYNCED` (0) from `frontend/src/services/db.js`,
  never `true`/`false`: IndexedDB cannot index a boolean, so a boolean row drops out of
  `where("synced")`. `frontend/test/guards/synced_encoding.test.js` enforces it on every `db.responses` write.
- A failed frappe-ui `call()` throws an Error carrying `status`, `exc_type` and `messages`.
  `failureKind(err)` in `useWAL.js` sorts it: 401/403 and Frappe's auth exc_types are a lost
  session (`needsLogin`), 417 (`ValidationError`) and other 4xx a refused submission, 5xx a 30s
  backoff, no status the network. Reuse it rather than reading `err.status` again.
- An acknowledged WAL entry is deleted, not kept as "synced"; its audio stays for
  `syncPendingAudio`. An entry the server did not answer stays pending as it was.
- `batch_push` tells a refusal from a fault of its own (`is_refusal` in `api/sync.py`, by Frappe's
  `http_status_code`). A refusal is `FAILED` or `REJECTED` with a reason for the surveyor, and counts
  towards quarantine. A fault is `SERVER_ERROR` with no text: the exception goes to the Error Log and
  the audit log, and the device keeps the entry pending with `server_fault` set until it goes through.
  Never send `str(e)` of an unexpected exception to a device.
- A project's helpline and SOPs ride on each cached template (`frontend/src/utils/projectHelp.js`, from
  `survey.project_help`). `get_schema` sends no project fields, so `cacheTemplateLocally` merges
  the cached row under the payload rather than replacing it.
- Frappe sanitizes a Text Editor field on save only; `db_set`, data import and SQL skip it. Any
  stored HTML the PWA renders is sanitized on read with `sanitize_html(..., always_sanitize=True)`.
- A Text Editor field the PWA shows as text goes through `frappe.core.utils.html_to_plain_text`
  on the server (`survey.project_description`). It puts a space either side of an inline tag
  (`<strong>micro</strong>-enterprises` gives "micro -enterprises"), so compare its output with
  whitespace collapsed, and keep the field free of mid-word formatting.
- Fixture sync force-imports: every migrate deletes a record in `fixtures/` and creates it again from the file,
  so a site's own changes, its child rows and its "Created" date go, and a deleted record comes back. Keep only
  what the app owns there (`test_starter_records.py` holds the list). A record a site may change goes in
  `starter/`, which `install.add_starter_records` loads once, on install. An import also skips field defaults, so
  a new Check that defaults to 1 arrives as 0. Never ship a client's own records (#139).
- Test sync against frappe-ui's `call()`, mocked with
  `vi.mock("frappe-ui", async (importOriginal) => ({ ...(await importOriginal()), call: vi.fn() }))`,
  and `createWAL()` called outside a component, which starts no listeners or interval.
- Every request to `omniquery.api.sync` goes through `syncCall` in `useWAL.js`, never plain
  `call()` (#127, #160); `frontend/test/guards/sync_calls_check_session.test.js` enforces it. A sync sent
  after the session ended runs as Guest, and on a public template the server files it under the
  Guest Surveyor and refuses the surveyor's own retry as an overwrite. `syncCall` follows Frappe
  desk's `frappe.request.is_session_expired`: a page loaded for a signed-in user whose `user_id`
  cookie is now Guest sends nothing. A citizen's page is booted as Guest and syncs as before.
- `user_id` is a browser-session cookie with no expiry, and the service worker serves the cached
  `/omniquery` page offline, so after the browser reopens offline the cookie can be gone while the
  `sid` is still good. A missing (or another user's) cookie is checked with
  `frappe.auth.get_logged_user`, which is not `allow_guest`, so a Guest gets 403.
- Frappe's `session_expired` flag (`sessions.py`) is set only for the first request after a session
  ends; that response resets the cookies to `sid=Guest`, and later requests are plain Guest. A
  server-side check on it (`refuse_ended_session`) catches one request and no more.
- Refuse a Guest on an `allow_guest` sync method with `refuse_guest()` in `sync.py` (Frappe's own
  `PermissionError` and message from `frappe.is_whitelisted`), never a `REJECTED` result:
  `markSynced` quarantines any `REJECTED`, so a surveyor's good interview would leave the queue.
  Write the Sync Audit Log row before refusing; it is where a manager finds the refused interview.

## Fix loop: where the work is

- **Tracking issue [#50](https://github.com/OmmNoMi/omniquery/issues/50)** lists every finding from the OmmNoMi-standards test pass, grouped by area and persona. It is the backlog.
- **`ROADMAP.md`** → "Standards Refactor" mirrors #50. Tick both when an issue closes.
- **Security findings (S1–S13)** are not public: the repo is public and private vulnerability reporting is not enabled yet. They live in a private file kept by the owner, outside the repo. Never paste their details into an issue, PR, commit message or code comment.
- Every issue is written the same way: **Persona hurt / What happens / Where / OmmNoMi rule broken / Failing test first / Frappe-native fix**. Use those sections as the spec.

## Fix loop: one issue per branch

One issue (or a tightly related set) per branch and per PR.

1. **Branch** from `develop`: `fix/<issue-number>-<short-slug>` (e.g. `fix/48-template-permission-sql`).
2. **Test first.** Write the test from the issue's "Failing test first" section and run it. It must fail for the reason the issue describes before any fix is written.
   - Server: `omniquery/tests/`, run with `bench --site omniquery-test.localhost run-tests --app omniquery`.
   - UI: Playwright through `bench --site omniquery-test.localhost run-ui-tests omniquery`.
   - Test through the real entry points (`frappe.get_list`, `frappe.has_permission`, the whitelisted API, the rendered page), not private helpers. A helper test can pass while the wired-up behaviour is broken (see #62).
   - Write the test as an invariant that also covers future code, not just the one line that broke.
3. **Fix** using the issue's "Frappe-native fix": frappe-ui components, Frappe Roles, DocPerms, User Permissions, Workflow, Number Cards, Reports. Build custom only when Frappe has nothing for it.
4. **Local gates**, all green: `run-tests`, `run-ui-tests`, `pre-commit run --all-files`.
5. **Raise the PR** against `develop` as [CONTRIBUTING.md](CONTRIBUTING.md) describes: pictures of every changed state before and after, taken with made-up data, and a description that passes `python3 scripts/check_pr.py body.md`. Take the "before" pictures ahead of step 3; they cannot be taken afterwards.

## Fix loop: retest before merge

Every PR is tested again on the local bench before it can reach `develop`.

1. Check out the PR branch in `apps/omniquery` on the `version-16` bench, then `bench --site ommnomi.local migrate` and `bench build --app omniquery`. The site is host-routed: open `http://ommnomi.local:8003`, not localhost.
2. Reproduce the issue's steps in the browser **as the persona the issue names**, on desktop and at 375px:
   - OmniQuery User (surveyor): `oq.surveyor.test@example.com`
   - OmniQuery Manager: `oq.manager.test@example.com`
   - Project Analyst on OQP-001-001: `oq.analyst.test@example.com`
   - Guest: a private window on `/survey/<slug>`
3. Check the issue's whole "What happens" list, not only the headline, plus the console and the bench log for new errors.
4. Post the result as a PR comment: what was checked, as whom, at which widths, and pass or fail per item.

**Pass:** the PR is merged into `develop`, the issue closes, and #50 and `ROADMAP.md` are ticked.
**Fail:** the PR is not merged. It stays open as a preview on its branch, the comment says what failed, the fix continues on the same branch, and the retest runs again.

Nothing reaches `develop` without a passing retest.

## Desk forms (29 December 2026)

- **The first press on Save can do nothing (Frappe bug, worth reporting).** Leaving a changed field makes
  Frappe redraw the label inside the button between mouse down and mouse up, so no click is sent. Seen on
  Frappe's Note and ToDo too. OmniDesk's stylesheet cures it; do not add a click handler here.
- **`frm.perm` knows the role, not the record.** Read `frm.get_docinfo().permissions.write` before showing a
  button that changes a platform question or choice list.
- **`Language.enabled` is about Frappe's own screens.** Hindi is off on a fresh site, so survey languages come
  from `api/translations.get_languages`, never from enabled languages.
- **`frappe.locale.get_locale_value` fails when the language is empty (Frappe bug).** It happens in a console
  script; set `frappe.local.lang = "en"` first.
- **Rows are saved in `display_order`.** A row moved on screen goes back unless the move also sets it.
- **Frappe allows one amendment per record,** so a survey's versions form one line, never branches.
- **Frappe bug, not fixed upstream (seen in 16.60.2): form tabs never move `aria-selected` or the Tab stop.** `Tab.set_active()` in `form/tab.js` adds the `active` class first, so Bootstrap's own handler sees an active tab and returns early. After any click a screen reader still hears the first tab as the selected one. The fix belongs in OmniDesk or Frappe, for every form. Until then a test asks what the tab shows, not `aria-selected`.
- **Library questions are added in the draft survey, never from the Questions list.** Only a draft can take them. Both the picker and a question row search through `api/question_library.search_questions`, so the rule for what is offered lives in one place.
- **Frappe's `MultiSelectDialog` uses `columns` only when `get_query()` returns a `query`.** It cuts every cell short with `.ellipsis`, and has no option for the search label or placeholder: set them on `dialog.fields_dict.search_term` once the dialog is drawn.
- **`hidden-xs` hides at every width inside a Frappe 16 dialog.** Use `d-none d-sm-flex`.
- **Switching a test site to an older branch does not bring its older sidebar back.** Migrate skips a sidebar file older than the site's row, so `test_workspace_fixtures` fails until that file is imported with `import_file_by_path(path, force=True)`.

## Frappe gotchas from the October test pass

- Impersonation (Frappe v16): User form, Impersonate, reason, Confirm. There is no "stop
  impersonating"; log out from the sidebar user menu and sign in again. In the Claude Code browser
  pane the first Confirm sometimes logs in on the server but leaves the browser on the old session;
  check `frappe.session.user` and confirm again if needed.
- `frappe.db.escape()` already adds quotes. Wrapping its output in `'...'` produces `''value''` and
  a MariaDB 1064 error (#48).
- A `permission_query_conditions` hook also applies to joins. The Template condition runs whenever
  another list joins Template to show its title, so a broken Template condition also breaks the
  Responses list.
- A `has_permission` hook can only refuse; a `permission_query_conditions` hook only narrows a list.
  A doctype needs both, or its list hides what a direct link opens. `tests/test_permissions.py` fails
  when a role below the site-wide ones gets a DocPerm on a doctype without them.
- In those hooks compare the stored value with the new one (`linked_values`). Checking only the new
  one lets a user pull another workspace's record into their own.
- Frappe does not sanitize Attach, Attach Image, Barcode, Code or JSON fields
  (`frappe/model/base_document.py`). Never build HTML from them in form scripts.
- `frappe.get_all` ignores permissions. Any whitelisted method that returns records must use
  `frappe.get_list` or check permissions itself.
- `page.add_secondary_action` does not exist on a v16 desk page (#47).
- `["in", [""]]` is not "match nothing". Frappe writes it as `IFNULL(field, '') IN ('')`, which matches
  every row where the field is empty. A cleanup spec built as `found or [""]` deletes every such row
  when the list comes back empty: on 9 Dec 2026 one reached every Platform question (no
  `survey_template`) on ommnomi.local. `delete_test_docs` now drops `""` from an `in` list and skips a
  spec that has nothing left; build any other `in` filter the same way.
- A published template is submitted (#28). Anything that changes it afterwards (a translation, a
  recompiled schema) writes with `db_set`, not `save()`, which would raise UpdateAfterSubmitError.
- Frappe runs no controller hook on a child row when its parent saves. The Supported Language
  rows of a Project or Template get their Language record from the parent's `before_validate`
  (`ensure_languages`), not from the child's own `validate`.
- Two desk pages opened at the same moment by a brand-new session: one can answer with a 500. Both
  write the session's first CSRF token, and MariaDB refuses the second with error 1020, "Record has
  changed since last read in table 'tabSessions'" (`frappe/sessions.py`, `generate_csrf_token`;
  upstream candidate). A reload works. A script that opens pages in parallel opens one first.
