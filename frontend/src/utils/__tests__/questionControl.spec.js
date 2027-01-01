import { describe, it, expect } from "vitest";
import { controlOptions, controlTypeLabel, displayModeForCount, keepStandingAlone, questionControl, templateDisplayMode } from "../questionControl";

const kind = (question) => questionControl({ question_code: "q", label_en: "Question", ...question }).kind;
const words = { __: (text) => text, getOptionLabel: (option) => option.label };

describe("keepStandingAlone", () => {
  const { standsAlone } = questionControl({ field_type: "Multiple Choice (Checkbox)", options: ["Cow", "Goat", "None"], validation_rules: { stands_alone: "None" } });
  it.each([
    ["None clears the others", ["Cow", "Goat"], ["Cow", "Goat", "None"], ["None"]],
    ["another choice takes None away", ["None"], ["None", "Cow"], ["Cow"]],
    ["unticking changes nothing else", ["Cow", "Goat"], ["Cow"], ["Cow"]],
    ["a first tick from no answer", "", ["None"], ["None"]],
  ])("%s", (_name, before, after, kept) => expect(keepStandingAlone(standsAlone, before, after)).toEqual(kept));

  it("leaves a question without one alone", () => {
    expect(keepStandingAlone([], ["Cow"], ["Cow", "None"])).toEqual(["Cow", "None"]);
    expect(keepStandingAlone(undefined, "", "Cow")).toBe("Cow");
  });
});

describe("questionControl", () => {
  it("shows a number's unit, in its languages", () => {
    const rules = { unit: " acres ", unit_translations: { hi: "एकड़" } };
    expect(questionControl({ field_type: "Decimal", validation_rules: rules })).toMatchObject({ unit: "acres", unitTranslations: { hi: "एकड़" } });
  });

  it.each([
    ["text", { field_type: "Text" }],
    ["text", {}],
    ["longtext", { field_type: "Long Text" }],
    ["number", { field_type: "Integer" }],
    ["number", { field_type: "Decimal" }],
    ["currency", { field_type: "Currency (INR)" }],
    ["currency", { field_type: "Text", control_variant: "Currency" }],
    ["choice", { field_type: "Select", options: ["A", "B", "C"] }],
    ["choice", { field_type: "Check" }],
    ["year", { field_type: "Integer", control_variant: "Year" }],
    ["range", { field_type: "Range (Slider)" }],
    ["rating", { field_type: "Rating (1-5)" }],
    ["date", { field_type: "Date" }],
    ["time", { field_type: "Time" }],
  ])("%s: %o", (expected, question) => {
    expect(kind(question)).toBe(expected);
  });

  it("reads money from the label only on a plain text or number question", () => {
    for (const label_en of ["Rent (Rs.)", "Rent in rupees", "Rent ₹", "Rent INR"]) expect(kind({ field_type: "Integer", label_en }), label_en).toBe("currency");
    expect(kind({ field_type: "Long Text", label_en: "Where the Rs. went" })).toBe("longtext");
    expect(kind({ field_type: "Date", label_en: "When the Rs. came" })).toBe("date");
    expect(kind({ field_type: "Select", options: ["Below Rs. 500", "More"], label_en: "Rs. a day" })).toBe("choice");
    expect(kind({ options: ["Below Rs. 500", "More"], label_en: "Rs. a day" })).toBe("choice");
    expect(kind({ field_type: "Integer", label_en: "Hours a day" })).toBe("number");
  });

  it("does not take a year, an age or a role for money, but keeps wages and what the template calls money", () => {
    for (const label_en of ["Year the Rs. loan began", "Age when Rs. were lent", "Role with Rs."]) expect(kind({ field_type: "Integer", label_en }), label_en).toBe("number");
    expect(kind({ field_type: "Integer", label_en: "Monthly wages (Rs.)" })).toBe("currency");
    expect(kind({ field_type: "Currency (INR)", label_en: "Income last year" })).toBe("currency");
  });

  it("knows several choices from one, and a whole number from a fraction", () => {
    expect(questionControl({ field_type: "Multiple Choice (Checkbox)", options: ["A"] }).multiple).toBe(true);
    expect(questionControl({ field_type: "Select", options: ["A"] }).multiple).toBe(false);
    expect(questionControl({ field_type: "Integer" }).wholeNumber).toBe(true);
    expect(questionControl({ field_type: "Decimal" }).wholeNumber).toBe(false);
  });

  it("takes a range's limits from its rules, then its options, then 0 to 7", () => {
    const range = (extra) => questionControl({ field_type: "Range (Slider)", label_en: "How long", ...extra }).range;
    expect(range({ validation_rules: { min: 2, max: 9, step: 3, unit: " km " } })).toEqual({ min: 2, max: 9, step: 3, unit: "km" });
    expect(range({ options: ["1", "12"], label_en: "Months open" })).toEqual({ min: 0, max: 12, step: 1, unit: "Months" });
    // choices kept by a parent's answer are not a list
    expect(range({ options: { Baran: ["1"] } })).toEqual({ min: 0, max: 7, step: 1, unit: "" });
  });
});

describe("the choices and how they are shown", () => {
  it("offers Yes and No without choices of its own, and five years for a year", () => {
    const check = { field_type: "Check" };
    expect(controlOptions(words, questionControl(check), check).map((o) => o.value)).toEqual([true, false]);
    const year = { control_variant: "Year" };
    const now = new Date().getFullYear();
    expect(controlOptions(words, questionControl(year), year).map((o) => o.value)).toEqual([now, now - 1, now - 2, now - 3, now - 4]);
  });

  it("follows the template, then the number of choices", () => {
    expect(templateDisplayMode({ control_variant: "Combobox" })).toBe("combobox");
    expect(templateDisplayMode({ control_variant: "Radio" })).toBe("grid");
    expect(templateDisplayMode({ field_type: "Single Choice (Dropdown)" })).toBe("");
    expect(templateDisplayMode({ field_type: "Single Choice (Dropdown)" }, { byType: true })).toBe("combobox");
    expect([displayModeForCount(25), displayModeForCount(26)]).toEqual(["grid", "combobox"]);
  });

  it("names the kind of answer for Question Settings", () => {
    const name = (question) => controlTypeLabel(words.__, questionControl(question));
    expect(name({ field_type: "Check" })).toBe("Yes / No");
    expect(name({ field_type: "Select", options: ["A"] })).toBe("Select");
    expect(name({ field_type: "Multiple Choice (Checkbox)", options: ["A"] })).toBe("Multi-select");
    expect(name({ field_type: "Currency (INR)" })).toBe("Currency");
    expect(name({ field_type: "Text" })).toBe("Text");
    expect(name({ field_type: "Photo Upload" })).toBe("Photo");
    expect(name({ field_type: "Digital Signature" })).toBe("Signature");
  });
});
