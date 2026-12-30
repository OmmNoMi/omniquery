import { describe, it, expect } from "vitest";
import { answerChoice, askedAfterQuestion, askedOnlyIf, byQuestionCode, choiceOptions, choicesWaitMessage, choicesWaitOn, dependsOnQuestion, hasOptions, optionsForParent, parentAnswer, staleDependentAnswers } from "../cascadingOptions";

// #24: Block offers only the chosen District's blocks. omniquery/services/cascading_options.py
// checks the same rules on the server.

const BLOCKS = { Baran: ["Baran", "Chhipabarod"], Churu: ["Ratangarh", "Sujangarh"] };
const district = { question_code: "district", options: ["Baran", "Churu"] };
const block = { question_code: "block", depends_on_field: "district", options: BLOCKS };
const village = {
  question_code: "village",
  depends_on_field: "block",
  options: { Ratangarh: ["Bhojasar"], Baran: ["Kishanganj"], Chhipabarod: ["Atru"] },
};

describe("cascading options (#24)", () => {
  it("offers a dependent question nothing until its parent is answered", () => {
    expect(optionsForParent(BLOCKS, "Churu")).toEqual(["Ratangarh", "Sujangarh"]);
    for (const blank of [undefined, null, "", []]) expect(optionsForParent(BLOCKS, blank)).toEqual([]);
    expect(optionsForParent({ "": ["x"] }, []), "every box cleared is no answer, not the answer \"\"").toEqual([]);
    expect(optionsForParent(BLOCKS, "Jaipur")).toEqual([]);
    expect(optionsForParent({ 1: ["a"] }, 1)).toEqual(["a"]);
    expect(optionsForParent(["x"], undefined)).toEqual(["x"]);
    expect(optionsForParent(undefined, "Baran")).toEqual([]);
  });

  it("counts grouped options as options", () => {
    expect(hasOptions(BLOCKS)).toBe(true);
    expect(hasOptions(["x"])).toBe(true);
    for (const none of [{}, [], null, undefined, "x"]) expect(hasOptions(none)).toBe(false);
  });

  it("says what a dependent question's choices wait on", () => {
    for (const blank of [undefined, null, "", []]) expect(choicesWaitOn(block, blank)).toBe("parent");
    expect(choicesWaitOn(block, "Jaipur")).toBe("none");
    expect(choicesWaitOn(block, "Baran")).toBeNull();
    expect(choicesWaitOn(district, undefined), "a question that depends on nothing").toBeNull();
    expect(choicesWaitOn({ ...block, options: ["a"] }, undefined), "a flat list is offered as it is").toBeNull();
    expect(choicesWaitOn(null, undefined)).toBeNull();
    expect(choicesWaitOn(block, 0), "0 is an answer: there are no blocks for it").toBe("none");
    expect(choicesWaitOn({ ...block, depends_on_field: "" }, undefined), "grouped choices with no parent named").toBeNull();
  });

  // PR #173 review: the note names the parent's answer as the surveyor saw it picked
  it("names the parent's answer by the choice it picked, from any group", () => {
    const hindiDistrict = { ...district, options_translated: ["बारां", "चूरू"] };
    expect(answerChoice(hindiDistrict, "Churu")).toEqual({ value: "Churu", label: "Churu", compiled: "चूरू" });
    const hindiBlock = { ...block, options_translated: { Baran: ["बारां", "छीपाबड़ौद"], Churu: ["रतनगढ़", "सुजानगढ़"] } };
    expect(answerChoice(hindiBlock, "Sujangarh"), "a grouped parent: Village under Block").toEqual(
      { value: "Sujangarh", label: "Sujangarh", compiled: "सुजानगढ़" });
    const labelled = { question_code: "d", options: [{ value: "BRN", label: "Baran" }] };
    expect(answerChoice(labelled, "BRN")).toEqual({ value: "BRN", label: "Baran", compiled: "" });
    expect(answerChoice(district, 0), "0 is not the first choice").toEqual({ value: 0, label: "0", compiled: "" });
    expect(answerChoice(district, "Jaipur")).toEqual({ value: "Jaipur", label: "Jaipur", compiled: "" });
    expect(answerChoice(null, "Jaipur")).toEqual({ value: "Jaipur", label: "Jaipur", compiled: "" });
  });

  it("says a parent's answer has no choices in the surveyor's words for it", () => {
    const fmt = (text, args = []) => text.replace(/\{(\d)\}/g, (_, i) => args[i]);
    const t = { __: fmt, getQuestionLabel: (q) => q.label_en, getOptionLabel: (c) => c.compiled || c.label };
    const hindiDistrict = { ...district, label_en: "Q1. District", options_translated: ["बारां", "चूरू"] };
    const onlyBaran = { ...block, options: { Baran: BLOCKS.Baran } };
    expect(choicesWaitMessage(t, onlyBaran, "Churu", hindiDistrict)).toBe("There are no choices for चूरू.");
    expect(choicesWaitMessage(t, onlyBaran, "Jaipur", hindiDistrict)).toBe("There are no choices for Jaipur.");
    expect(choicesWaitMessage(t, onlyBaran, [], hindiDistrict)).toBe("Answer “District” (Q1) first. These choices depend on it.");
    expect(choicesWaitMessage(t, onlyBaran, "Baran", hindiDistrict)).toBe("");
  });

  it("finds the question a dependent question waits on", () => {
    const byCode = byQuestionCode([district, block, village]);
    expect(dependsOnQuestion(block, byCode)).toBe(district);
    expect(dependsOnQuestion(village, byCode)).toBe(block);
    expect(dependsOnQuestion(district, byCode)).toBeNull();
    expect(dependsOnQuestion(block, new Map())).toBeNull();
    expect(dependsOnQuestion(block, undefined)).toBeNull();
    expect(byQuestionCode(undefined).size).toBe(0);
  });

  it("reads the parent's answer", () => {
    expect(parentAnswer(block, { district: "Baran" })).toBe("Baran");
    expect(parentAnswer(district, { district: "Baran" })).toBeUndefined();
    expect(parentAnswer(block, undefined)).toBeUndefined();
  });

  // the label is the authored text and compiled its translation from template submit, in the
  // submitter's language; getOptionLabel picks between them for the surveyor (#165)
  it("keeps the authored value and label, with the compiled translation beside them", () => {
    const hindi = { ...block, options_translated: { Baran: ["बारां", "छीपाबड़ौद"], Churu: ["रतनगढ़", ""] } };
    expect(choiceOptions(hindi, "Baran")).toEqual([
      { value: "Baran", label: "Baran", compiled: "बारां" },
      { value: "Chhipabarod", label: "Chhipabarod", compiled: "छीपाबड़ौद" },
    ]);
    expect(choiceOptions(hindi, "Churu")[1]).toEqual({ value: "Sujangarh", label: "Sujangarh", compiled: "" });
    expect(choiceOptions({ options: ["Yes"], options_translated: [5] })).toEqual([{ value: "Yes", label: "Yes", compiled: "" }]);
    expect(choiceOptions({ options: [{ value: 1, label: "One" }, { label: "Two" }] })).toEqual([
      { value: 1, label: "One", compiled: "" },
      { value: "Two", label: "Two", compiled: "" },
    ]);
  });

  it("clears a block from another district, and what hangs under it", () => {
    // toStrictEqual: toEqual reads a missing key as undefined, so it could not tell village was left
    const questions = [district, block, village];
    expect(staleDependentAnswers(questions, { district: "Churu", block: "Baran", village: "Kishanganj" }, "district"))
      .toStrictEqual({ block: undefined, village: undefined });
    expect(staleDependentAnswers(questions, { district: "Baran", block: "Baran", village: "Kishanganj" }, "district"),
      "a block still offered is kept").toStrictEqual({});
    expect(staleDependentAnswers(questions, { district: "Churu", village: "Atru" }, "district")).toStrictEqual({});
    expect(staleDependentAnswers(questions, { block: "Ratangarh", village: "Atru" }, "block")).toStrictEqual({ village: undefined });
  });

  it("keeps only the choices of a multiple answer that are still offered", () => {
    const multi = { ...block, field_type: "Multiple Choice" };
    expect(staleDependentAnswers([district, multi], { district: "Churu", block: ["Ratangarh", "Baran"] }, "district"))
      .toStrictEqual({ block: ["Ratangarh"] });
    expect(staleDependentAnswers([district, multi], { district: "Churu", block: ["Baran"] }, "district"))
      .toStrictEqual({ block: undefined });
    expect(staleDependentAnswers([district, multi], { district: "Churu", block: ["Sujangarh"] }, "district")).toStrictEqual({});
  });
});

describe("ask only if, as the interviewer reads it", () => {
  const toilet = { question_code: "toilet", label: "4. Is there a toilet?", options: ["Yes", "No"], options_translated: ["हाँ", "नहीं"] };
  const byCode = new Map([["toilet", toilet]]);
  const words = { getQuestionLabel: (q) => q.label, getOptionLabel: (choice) => choice.compiled || choice.label };
  const asked = (conditional_logic) => ({ question_code: "used", conditional_logic });

  it("names the question and the answer in the survey's language, not their codes", () => {
    const question = asked({ depends_on: "toilet", equals: "Yes" });
    const parent = askedAfterQuestion(question, byCode);
    expect(parent).toBe(toilet);
    expect(askedOnlyIf(words, question, parent)).toBe("“Is there a toilet?”: हाँ");
    expect(askedOnlyIf(words, asked({ parent_question: "toilet", in: ["Yes", "No"] }), toilet)).toBe("“Is there a toilet?”: हाँ, नहीं");
  });

  it("says nothing about a question everyone is asked, or a parent that is not there", () => {
    expect(askedAfterQuestion({ question_code: "x" }, byCode)).toBeNull();
    expect(askedOnlyIf(words, { question_code: "x" }, toilet)).toBe("");
    expect(askedAfterQuestion(asked({ depends_on: "gone", equals: "Yes" }), byCode)).toBeNull();
    expect(askedOnlyIf(words, asked({ depends_on: "gone", equals: "Yes" }), null)).toBe("");
  });
});
