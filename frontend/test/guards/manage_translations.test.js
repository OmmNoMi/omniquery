import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// The Translate window of surveys, questions and choice lists, run with a stand-in for the few Desk calls it
// makes. playwright/tests/survey_writing.spec.js drives the real one.
const file = path.resolve(__dirname, "../../../omniquery/public/js/omniquery_translate.js");
const QUESTION = { field_type: "Single Choice (Radio)", question: "Q-1", scope: "Survey", question_version: 1 };
const DATA = {
  sections: [{ code: "S1", title: "About you", translated_title: "MW-SECTION" }],
  questions: [
    { ...QUESTION, code: "WATER", label: "Water", options: ["Other", 1], translated_options: ["MW-WATER", null] },
    { ...QUESTION, code: "CROP", label: "Crop <b>", options: ["Other"], translated_options: ["MW-CROP"], question: null },
  ],
  shared_translations: { Water: "SHARED" },
};

let calls, confirm, dialog, body, values, frm, omniquery;
const answer = async (call, message) => {
  call.resolve(message);
  await new Promise((done) => setTimeout(done));
};
const settle = () => new Promise((done) => setTimeout(done));

class Dialog {
  constructor(settings) {
    dialog = this;
    this.settings = settings;
    this.buttons = { primary: { label: settings.primary_action_label }, secondary: {} };
    values = Object.fromEntries(settings.fields.map((f) => [f.fieldname, f.default]));
  }
  show() {}
  hide = vi.fn();
  get_field = () => ({ $wrapper: { html: (html) => (body.innerHTML = html), get: () => body, on: vi.fn() } });
  get_value = (field) => values[field];
  set_value = (field, value) => (values[field] = value);
  set_df_property = vi.fn();
  get_primary_btn = () => this.buttons.primary;
  get_secondary_btn = () => ({ toggleClass: (_name, hidden) => (this.buttons.secondary.hidden = hidden) });
  set_btn_label = (button, label) => (button.label = label);
  set_secondary_action_label = vi.fn();
  set_secondary_action = (action) => (this.go_back = action);
}

const open = async (row) => {
  omniquery.translate_row(frm, row);
  await settle();
  await answer(calls.pop(), [{ code: "en" }, { code: "mwr" }, { code: "hi" }]);
  await answer(calls.pop(), structuredClone(DATA));
};

let ids = 0;
beforeEach(async () => {
  calls = [];
  document.body.innerHTML = "<div></div>";
  body = document.body.firstChild;
  confirm = null;
  const questions = DATA.questions.map(({ code }, i) => ({ parentfield: "questions", idx: i + 1, question_code: code }));
  frm = {
    doc: { name: "SURVEY", questions },
    meta: {},
    is_dirty: () => false,
    save: vi.fn(),
    reload_doc: vi.fn(),
  };
  const frappe = {
    provide: vi.fn(),
    ui: { form: { on: vi.fn() }, Dialog },
    dom: { get_unique_id: () => `unique-${++ids}` },
    utils: { escape_html: (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;") },
    xcall: (method, args) => new Promise((resolve, reject) => calls.push({ method, args, resolve, reject })),
    confirm: (_message, yes, no) => (confirm = { yes, no }),
    show_alert: vi.fn(),
  };
  const __ = (text, args = []) => text.replace(/\{(\d+)\}/g, (_, i) => args[i]);
  omniquery = {};
  new Function("frappe", "omniquery", "__", "cint", fs.readFileSync(file, "utf-8"))(frappe, omniquery, __, Number);
  await open(frm.doc.questions[0]);
});

const boxes = () => [...body.querySelectorAll("input")];
const labels = () => boxes().map((box) => box.labels[0]?.textContent);
const box = (label) => boxes().find((b) => b.labels[0].textContent === label);
const change_language = (language) => {
  values.target_language = language;
  dialog.settings.fields.find((f) => f.fieldname === "target_language").onchange();
};
const press_primary = () => dialog.settings.primary_action();

describe("Translate window", () => {
  // a window that was closed stays in the page, so its boxes must not answer for the open one's labels
  it("gives every box an id of its own, in every window opened", async () => {
    const first = boxes().map((input) => input.id);
    await open(frm.doc.questions[0]);
    const all = [...first, ...boxes().map((input) => input.id)];
    expect(new Set(all).size).toBe(all.length);
  });

  it("opens at the row whose button was pressed, with that question's own translations", async () => {
    expect(labels()).toEqual(["Water", "Other", "1"]);
    expect(box("Other").value).toBe("MW-WATER");
    await open(frm.doc.questions[1]);
    expect(labels()).toEqual(["Crop <b>", "Other"]);
    expect(box("Other").value).toBe("MW-CROP");
  });

  it("starts in the first box that still misses something", async () => {
    expect(dialog.first_box.labels[0].textContent).toBe("1");
  });

  it("saves the form first, since what is translated is the saved wording", async () => {
    frm.is_dirty = () => true;
    await open(frm.doc.questions[0]);
    expect(frm.save).toHaveBeenCalledOnce();
  });

  it("saves only what changed, an emptied one included, and a number as text", async () => {
    box("Other").value = "";
    box("1").value = "MW-1";
    press_primary();
    expect(calls.pop().args.translations).toEqual([
      { source_text: "Other", translated_text: "", context: "WATER" },
      { source_text: "1", translated_text: "MW-1", context: "WATER" },
    ]);
  });

  it("saves nothing when nothing was typed, and goes to the next question with a gap", async () => {
    press_primary();
    await settle();
    expect(calls).toEqual([]);
    expect(labels()).toEqual(["Crop <b>", "Other"]);
  });

  it("stays on the question, with what was typed, when it could not be saved", async () => {
    box("Other").value = "typed";
    press_primary();
    calls.pop().reject(new Error("no connection"));
    await settle();
    expect(box("Other").value).toBe("typed");
    expect(labels()).toContain("Water");
    press_primary();
    expect(calls).toHaveLength(1);
  });

  it("saves what was typed when the window is closed", async () => {
    box("Other").value = "typed";
    const closed = dialog.settings.on_hide();
    await answer(calls.pop());
    await closed;
    expect(frm.reload_doc).toHaveBeenCalledOnce();
  });

  it("asks before another language replaces unsaved text", () => {
    box("Other").value = "typed";
    change_language("hi");
    expect(calls).toEqual([]);
    confirm.no();
    expect(values.target_language).toBe("mwr");
    expect(box("Other").value).toBe("typed");

    change_language("hi");
    confirm.yes();
    expect(calls.pop().args.language_code).toBe("hi");
  });

  it("changes the language without asking when nothing was typed", () => {
    change_language("hi");
    expect(confirm).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("ignores an answer for a language the person has left", async () => {
    change_language("hi");
    const slow = calls.pop();
    change_language("mwr");
    await answer(calls.pop(), structuredClone(DATA));
    await answer(slow, { sections: [{ code: "S1", title: "About you", translated_title: "HINDI" }] });
    expect(labels()).not.toContain("About you");
    expect(dialog.parts).toHaveLength(3);
  });

  it("names every box by its English text, never as markup, and tells what shows now", async () => {
    const water = box("Water");
    expect(body.querySelector(`#${water.getAttribute("aria-describedby")}`).textContent).toContain("SHARED");
    await open(frm.doc.questions[1]);
    expect(body.querySelector("b")).toBeNull();
  });

  it("sets no colours of its own", () => {
    expect(body.innerHTML).not.toMatch(/style=|#[0-9a-f]{6}|table-(light|secondary)|thead-light/i);
  });
});
