import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import QuestionCard from "../survey/QuestionCard.vue";
import FRangeSlider from "../common/FRangeSlider.vue";
import { useTranslation } from "../../composables/useTranslation";
import { setLanguages } from "../../../test/support/languages";

const minutes = { question_code: "minutes", label: "Minutes to the well", field_type: "Integer", validation_rules: { min: 10, max: 240 } };

describe("an answer outside its limits", () => {
  beforeEach(() => {
    setLanguages(useTranslation(), "en");
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  const cardWith = (modelValue) => mount(QuestionCard, { props: { question: minutes, modelValue } });

  it("says so once the typing pauses, and is never called answered", async () => {
    const card = cardWith("");
    await card.setProps({ modelValue: 300 });
    expect(card.text()).not.toContain("Answered");
    expect(card.find("[role=alert]").exists(), "not while still typing").toBe(false);
    await vi.advanceTimersByTimeAsync(700);
    expect(card.find("[role=alert]").text()).toBe("Enter a number from 10 to 240");

    await card.setProps({ modelValue: 30 });
    expect(card.find("[role=alert]").exists(), "gone at once when put right").toBe(false);
    expect(card.text()).toContain("Answered");
  });

  it("does not interrupt a number on its way to a right one", async () => {
    const card = cardWith("");
    await card.setProps({ modelValue: 3 });
    await vi.advanceTimersByTimeAsync(300);
    await card.setProps({ modelValue: 30 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(card.find("[role=alert]").exists()).toBe(false);
  });
});

describe("a slider's buttons and unit", () => {
  const slider = (props) => mount(FRangeSlider, { props: { modelValue: 110, min: 0, max: 200, step: 10, ...props } });

  it("gives every button room for the longest number", () => {
    const width = (props) => slider(props).find("[role=radiogroup]").attributes("style");
    expect(width({})).toContain("3ch");
    expect(width({ max: 10000, step: 5000 })).toContain("5ch");
  });

  it("shows the unit in the survey's language", async () => {
    setLanguages(useTranslation(), "mr");
    expect(slider({ unit: "litres", unitTranslations: { mr: "लिटर" } }).text()).toMatch(/110\s*लिटर/);
    setLanguages(useTranslation(), "en");
    expect(slider({ unit: "litres", unitTranslations: { mr: "लिटर" } }).text()).toMatch(/110\s*litres/);
  });
});
