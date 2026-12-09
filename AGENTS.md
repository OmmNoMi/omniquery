# AGENTS.md

Guidance for AI agents (and humans) working on OmniQuery. Read `CONTRIBUTING.md` for the coding invariants; this file covers how reported bugs get fixed, reviewed and merged.

## Where the work is

- **Tracking issue [#50](https://github.com/OmmNoMi/omniquery/issues/50)** lists every finding from the OmmNoMi-standards test pass, grouped by area and persona. It is the backlog.
- **`ROADMAP.md`** → "Standards Refactor" mirrors #50. Tick both when an issue closes.
- **Security findings (S1–S13)** are not public: the repo is public and private vulnerability reporting is not enabled yet. They live in a private file kept by the owner, outside the repo. Never paste their details into an issue, PR, commit message or code comment.
- Every issue is written the same way: **Persona hurt / What happens / Where / OmmNoMi rule broken / Failing test first / Frappe-native fix**. Use those sections as the spec.

## The fix loop

One issue (or a tightly related set) per branch and per PR.

1. **Branch** from `develop`: `fix/<issue-number>-<short-slug>` (e.g. `fix/48-template-permission-sql`).
2. **Test first.** Write the test from the issue's "Failing test first" section and run it. It must fail for the reason the issue describes before any fix is written.
   - Server: `omniquery/tests/`, run with `bench --site ommnomi.local run-tests --app omniquery`.
   - UI: Cypress through `bench --site ommnomi.local run-ui-tests omniquery`.
   - Test through the real entry points (`frappe.get_list`, `frappe.has_permission`, the whitelisted API, the rendered page), not private helpers. A helper test can pass while the wired-up behaviour is broken (see #62).
   - Write the test as an invariant that also covers future code, not just the one line that broke.
3. **Fix** using the issue's "Frappe-native fix": frappe-ui components, Frappe Roles, DocPerms, User Permissions, Workflow, Number Cards, Reports. Build custom only when Frappe has nothing for it.
4. **Local gates**, all green: `run-tests`, `run-ui-tests`, `pre-commit run --all-files`.
5. **Raise the PR** against `develop`: fill `.github/PULL_REQUEST_TEMPLATE.md`, write `Closes #<n>`, and list the persona and screens to retest.

## Retest before merge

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

## Testing gotchas learned the hard way

- **Impersonation (Frappe v16):** User form → Impersonate → reason → Confirm. There is no "stop impersonating"; log out from the sidebar user menu and sign in again. In the Claude Code browser pane the first Confirm sometimes logs in on the server but leaves the browser on the old session; check `frappe.session.user` and confirm again if needed.
- **`frappe.db.escape()` already adds quotes.** Wrapping its output in `'...'` produces `''value''` and a MariaDB 1064 error (#48).
- **A `permission_query_conditions` hook also applies to joins.** The Template condition runs whenever another list joins Template to show its title, so a broken Template condition also breaks the Responses list.
- **Frappe does not sanitize Attach, Attach Image, Barcode, Code or JSON fields** (`frappe/model/base_document.py`). Never build HTML from them in form scripts.
- **`frappe.get_all` ignores permissions.** Any whitelisted method that returns records must use `frappe.get_list` or check permissions itself.
- **`page.add_secondary_action` does not exist** on a v16 desk page (#47).
- **Shared site:** `ommnomi.local` is a real shared site. Python checks run in a transaction that ends with `frappe.db.rollback()`; tests clean up in `tearDown()`.
