import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getSourceFiles } from "./sourceFiles.js";
import { hindiMessages } from "../support/poMessages.js";

const root = resolve(__dirname, "../..");
// __("...") in a script or a template, and a constant markText() marks for later (src/utils/text.js)
const MESSAGE = /\b(?:__|markText)\(\s*(["'`])((?:\\.|(?!\1)[^\\])+)\1/g;

const messagesIn = (source) =>
  [...source.matchAll(MESSAGE)].map(([, , text]) => text.replace(/\\(.)/g, "$1")).filter((text) => /[a-z]/i.test(text) && !text.includes("${"));

describe("the app's Hindi", () => {
  it("has a translation in hi.po for every message in src/", () => {
    const hindi = hindiMessages();
    const missing = getSourceFiles(resolve(root, "src")).flatMap((file) =>
      messagesIn(readFileSync(file, "utf8"))
        .filter((text) => !hindi[text])
        .map((text) => `${file.slice(root.length + 1)}: ${text}`)
    );
    expect(missing, "Add the Hindi to omniquery/locale/hi.po (AGENTS.md)").toEqual([]);
  });

  it("writes every date and time in the app's language, not the phone's", () => {
    const wrong = getSourceFiles(resolve(root, "src")).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/\.toLocale(?:Date|Time)String\((?!dateLocale\b).*/g)].map(([call]) => `${file.slice(root.length + 1)}: ${call}`)
    );
    expect(wrong, "Pass dateLocale from useTranslation").toEqual([]);
  });

  it("keeps the {0} placeholders of every message", () => {
    const slots = (text) => (text.match(/\{\d+\}/g) || []).sort().join();
    const wrong = Object.entries(hindiMessages()).filter(([source, hindi]) => slots(source) !== slots(hindi));
    expect(wrong.map(([source]) => source)).toEqual([]);
  });

  it("finds a message in each form it is written in", () => {
    expect(messagesIn(`{{ __('Go') }} __("Don't \\"x\\"") markText(\n  "Later") __(name)`)).toEqual(["Go", `Don't "x"`, "Later"]);
  });
});
