import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// The Manage Translations dialog of the Template form, run with a stand-in for the few Desk calls it
// makes. Desk loads the file as a plain script, so its functions are read back the same way.
const file = path.resolve(__dirname, "../../../omniquery/omniquery/doctype/omniquery_template/omniquery_template.js");
const QUESTION = { field_type: "Single Choice (Radio)", question: "Q-1", scope: "Survey", question_version: 1 };
const DATA = {
  sections: [{ code: "S1", title: "About you", translated_title: "MW-SECTION" }],
  questions: [
    { ...QUESTION, code: "WATER", label: "Water", options: ["Other", 1], translated_options: ["MW-WATER", null] },
    { ...QUESTION, code: "CROP", label: "Crop <b>", options: ["Other"], translated_options: ["MW-CROP"], question: null },
  ],
  shared_translations: { Water: "SHARED" },
};

let calls, confirm, script, dialog, body, language;

beforeEach(() => {
  calls = [];
  document.body.innerHTML = "<div></div>";
  body = document.body.firstChild;
  language = "mwr";
  confirm = null;
  const frappe = {
    ui: { form: { on: vi.fn() } },
    utils: { escape_html: (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;") },
    call: (options) => calls.push(options),
    confirm: (_message, yes, no) => (confirm = { yes, no }),
    show_alert: vi.fn(),
  };
  const __ = (text, args = []) => text.replace(/\{(\d+)\}/g, (_, i) => args[i]);
  const names = "change_translation_language, save_translations_from_dialog";
  script = new Function("frappe", "__", `${fs.readFileSync(file, "utf-8")}\nreturn { ${names} };`)(frappe, __);
  const $wrapper = { html: (html) => (body.innerHTML = html), get: () => body };
  dialog = {
    get_field: () => ({ $wrapper }),
    get_value: () => language,
    set_value: (_field, value) => (language = value),
    hide: vi.fn(),
  };
  script.change_translation_language(dialog, "SURVEY");
  calls.pop().callback({ message: DATA });
});

const inputs = () => [...body.querySelectorAll("input")];
const input = (context, source) => inputs().find((i) => i.dataset.context === context && i.dataset.source === source);
const save = () => {
  script.save_translations_from_dialog(dialog, { doc: { name: "SURVEY" } });
  return calls.pop()?.args.translations;
};

describe("Manage Translations", () => {
  it("shows each question's own translation of the same choice", () => {
    expect(input("WATER", "Other").value).toBe("MW-WATER");
    expect(input("CROP", "Other").value).toBe("MW-CROP");
  });

  it("saves only what changed, an emptied one included, and a number as text", () => {
    expect(save()).toBeUndefined();
    input("WATER", "Other").value = "";
    input("WATER", "1").value = "MW-1";
    expect(save()).toEqual([
      { source_text: "Other", translated_text: "", context: "WATER" },
      { source_text: "1", translated_text: "MW-1", context: "WATER" },
    ]);
  });

  it("asks before another language replaces unsaved text", () => {
    input("CROP", "Other").value = "typed";
    language = "hi";
    script.change_translation_language(dialog, "SURVEY");
    expect(calls).toEqual([]);
    confirm.no();
    expect(language).toBe("mwr");
    expect(input("CROP", "Other").value).toBe("typed");

    language = "hi";
    script.change_translation_language(dialog, "SURVEY");
    confirm.yes();
    expect(calls.pop().args.language_code).toBe("hi");
  });

  it("changes the language without asking when nothing was typed", () => {
    language = "hi";
    script.change_translation_language(dialog, "SURVEY");
    expect(confirm).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("ignores an answer for a language the person has left", () => {
    language = "hi";
    script.change_translation_language(dialog, "SURVEY");
    const slow = calls.pop();
    language = "mwr";
    script.change_translation_language(dialog, "SURVEY");
    calls.pop().callback({ message: DATA });
    slow.callback({ message: { sections: [{ code: "S1", title: "About you", translated_title: "HINDI" }] } });
    expect(input("SURVEY", "About you").value).toBe("MW-SECTION");
  });

  it("names every field by its English text, inside its question's group", () => {
    const names = inputs().map((field) => field.labels[0]?.textContent);
    expect(names).toEqual(["About you", "Water", "Other", "1", "Crop <b>", "Other"]);
    expect(body.querySelector("b")).toBeNull();
    for (const group of body.querySelectorAll("[role=group]")) {
      expect(body.querySelector(`#${group.getAttribute("aria-labelledby")}`).textContent).not.toBe("");
    }
    const water = input("WATER", "Water");
    expect(body.querySelector(`#${water.getAttribute("aria-describedby")}`).textContent).toContain("SHARED");
  });

  it("says when a question is only in this survey, and sets no colours of its own", () => {
    const groups = [...body.querySelectorAll("[role=group]")].map((g) => g.textContent);
    expect(groups[0]).toContain("Survey question, version 1");
    expect(groups[1]).toContain("Only in this survey");
    expect(body.innerHTML).not.toMatch(/style=|#[0-9a-f]{6}|table-(light|secondary)|thead-light/i);
  });
});
