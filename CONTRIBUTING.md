# Contributing to OmniQuery

Thank you for your interest in contributing to **OmniQuery**! As an open-source project by [OmmNoMi Automation LLP](https://omniquery.ommnomi.com), we value clean architecture, accessibility, testability, and developer craftsmanship.

Please take a few moments to review these guidelines before submitting code or opening issues.

---

## 📜 Code of Conduct

All contributors and maintainers are expected to adhere to our [Code of Conduct](CODE_OF_CONDUCT.md). Please report unacceptable behavior to **[omniquery@ommnomi.com](mailto:omniquery@ommnomi.com)**.

---

## 🌿 Branching Strategy & Workflow

1. **`develop` Branch**: The active development branch. All feature branches and bugfixes must be branched from and merged into `develop`.
2. **`main` Branch**: Reserved exclusively for stable production releases with verified release tags (e.g. `v1.0.0`).
3. **Feature Branches**: Use descriptive branch names:
   * `feat/user-facing-feature`
   * `fix/range-slider-tabindex`
   * `docs/update-architecture`
   * `refactor/sync-savepoint-pipeline`

---

## 🏛️ Architectural & Coding Invariants

Every contribution must satisfy the following core engineering standards:

### 1. 100% Frappe Native ORM (Zero Raw SQL)
* **Never use raw SQL queries** (`frappe.db.sql`).
* Always use standard Frappe ORM APIs (`frappe.get_doc`, `frappe.get_all`, `frappe.get_value`, `frappe.db.set_value`) or the Query Builder (`frappe.qb`).
* This ensures complete database engine portability, automatic RBAC permission query condition enforcement, and parameter injection protection.

### 2. Modular Functions ($\le 10$ Lines)
* Every function or method must be strictly $\le 10$ executable lines of code.
* Decompose procedural blocks into single-purpose, pure helper functions.

### 3. WCAG 2.2 AA Accessibility Standards
* **Accessible Non-Interactive Elements**: Never place raw `aria-label` on un-roled generic `<div>` or `<span>` elements; use visually hidden text (`<span class="sr-only">`).
* **Composite Controls & Roving Tabindex**: Any button row or group representing a single question choice (such as rating pills or range slider numbers) must act as a **single tab group** (`role="radiogroup"`, `role="radio"`, with `tabindex="0"` on the active value and `-1` on others) navigable via <kbd>ArrowLeft</kbd> and <kbd>ArrowRight</kbd>.
* **Focus Visibility**: Explicit high-contrast focus indicators matching the active theme (`ring-2 ring-indigo-400 ring-offset-2`).

### 4. Zero-Data-Loss Offline Durability
* Any user interaction, form input, or section completion in the PWA MUST update the persistent IndexedDB Write-Ahead Log (`OmniQueryDB`) via Dexie.js before attempting any asynchronous background sync.

---

## 🛠️ Local Development Setup

### 1. Clone into your Frappe Bench
```bash
cd ~/frappe-bench
bench get-app https://github.com/OmmNoMi/omniquery.git --branch develop
bench --site your-site.local install-app omniquery
bench build --app omniquery
```

### 2. Setup Pre-commit Hooks
We enforce automated linting and formatting via `pre-commit`:
```bash
cd apps/omniquery
pip install pre-commit
pre-commit install
```

To run lint checks manually:
```bash
pre-commit run --all-files
```

### 3. Python Linting & Formatting
OmniQuery uses [Ruff](https://github.com/astral-sh/ruff) for Python:
```bash
# Check for lint issues
ruff check .

# Auto-format Python code
ruff format .
```

---

## 🧪 Testing Guidelines

1. **Automated Unit Tests**:
   * All backend business logic, validation rules, and sync pipelines must be covered by automated test cases under `omniquery/tests/`.
   * Run the test suite:
     ```bash
     bench --site your-site.local run-tests --app omniquery
     ```
2. **Database Cleanliness (Mandatory Teardown)**:
   * Any test creating records in the active database must clean up created test records in a `tearDown()` method or a `finally:` block. Never leave orphan records in the developer database.

---

## 📝 Commit Message Conventions

We follow [Conventional Commits](https://www.conventionalcommits.org/):

* `feat: add configurable range button format and arrow key navigation`
* `fix: prevent duplicate sync submissions on network reconnect`
* `docs: update PWA installation guide`
* `test: add unit test for survey savepoint rollback`
* `refactor: split survey section validator into single-purpose helpers`

---

## 🚀 From an issue to a merge

The aim is that a reviewer can decide from the page alone, without running the code to find out what it does.

### 1. File the issue

* Use a form. Both ask who it is for, for pictures, and for "Done when": the list a tester checks.
* Before filing, read the code involved and look for other places with the same problem. Name them in the issue.
* Give it one kind label (`bug`, `enhancement`, `accessibility`, `documentation`), one severity label for a bug, and a milestone if a release is planned.

| Label | Meaning |
| --- | --- |
| `severity: blocker` | Answers are lost or exposed, or nobody can work |
| `severity: high` | A main task cannot be finished |
| `severity: medium` | There is a way around it |
| `severity: low` | Looks wrong or reads badly |

### 2. Take the "before" pictures first

Reproduce the problem as the person in the issue and photograph it before changing anything. It is hard to go back for this later.

* Use the same window for before and after: 1440 x 900, and 375 wide for a phone.
* Cover every state you touch: empty, filled in, error, and read-only if there is one.
* Use made-up data. This repository is public.
* Open each picture and read it before writing its caption.

### 3. Fix it, test first

Follow the fix loop in [AGENTS.md](AGENTS.md): one issue per branch, a test that fails first, then the change.

### 4. Open the pull request

1. Branch from `develop` and open the pull request against `develop`. Open it as a draft until the pictures and checks are done.
2. Write the [template](.github/PULL_REQUEST_TEMPLATE.md) in a file and check it. The check names what is missing:
   ```bash
   python3 scripts/check_pr.py body.md
   ```
3. Create it with the pictures. In the file, point at each one by path, like `![Survey list, empty](./after-empty.png)`:
   ```bash
   gh pr create --draft --base develop --body-file body.md --attach ./before-empty.png --attach ./after-empty.png
   ```
4. Open the page on GitHub and make sure every picture loads.
5. Copy the severity label and milestone from the issue. With several issues, use the worst severity.

A change nobody can see still needs proof: write "No screen changed:" and paste the test failing before and passing after.

### 5. Show where it stands

A pull request has one of these labels at a time.

| Label | Whose turn |
| --- | --- |
| `stage: ready for review` | The reviewer |
| `stage: changes requested` | The author |
| `stage: approved` | Whoever merges |

### 6. Review

A review says, in this order:

* the commit that was looked at;
* how many comment threads are still open, and for each one who opened it, what it asks, and whether the latest commit answers it;
* what was tried, as which user, at which widths;
* what must change, and what is only a suggestion;
* the issues filed for anything left for later.

Every pull request is retested on a local bench as the person it is for. A new commit after an approval needs a new look.
Reply on a thread with the commit that answers it. The person who opened the thread closes it.

### 7. Merge

Merge only with an approval, no open threads and a passing retest. If GitHub's own checks did not run, say so on the pull request and list the checks that passed locally. Then tick the item in `ROADMAP.md` and add a line to `CHANGELOG.md`.

---

Thank you for helping build next-generation offline data collection tooling!

---

<small>© 2026 OmmNoMi Automation LLP</small>
