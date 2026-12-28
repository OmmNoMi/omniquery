import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { mount } from "@vue/test-utils";
import { useSurvey } from "../useSurvey";
import { db } from "../../services/db";
import { dateError, dateLimits, startingDate } from "../../utils/dateRules";
import QuestionCard from "../../components/survey/QuestionCard.vue";
import GroupedQuestionCard from "../../components/survey/GroupedQuestionCard.vue";

// A date question took any day, years ahead too. Its rules can now start it with today and refuse a
// day outside its limits.
const RULES = { default: "today", max: "today" };
const visit = (validation_rules = RULES, extra = {}) => ({ question_code: "visit", label_en: "Survey Date", section_code: "s2", field_type: "Date", validation_rules, ...extra });
const __ = (text, args = []) => text.replace("{0}", args[0]);

// half past two at night, when toISOString() still gives the day before in India
beforeEach(() => vi.useFakeTimers({ now: new Date(2026, 11, 27, 2, 30), toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

function openSurvey(question = visit()) {
  const survey = useSurvey();
  survey.activeTemplate.value = {
    name: "TMPL-DATE",
    sections: [{ section_code: "s1" }, { section_code: "s2" }],
    questions: [{ question_code: "name", section_code: "s1", field_type: "Text" }, question],
  };
  return survey;
}

describe("a date question's rules", () => {
  it("reads today as the day on the device", () => {
    expect(startingDate(visit())).toBe("2026-12-27");
    expect(dateLimits(visit({ min: "2026-04-01", max: "today" }))).toEqual({ min: "2026-04-01", max: "2026-12-27" });
  });

  it("leaves other questions, and a rule it cannot read, alone", () => {
    expect(startingDate(visit(RULES, { field_type: "Text" }))).toBeUndefined();
    expect(startingDate(visit(null))).toBeUndefined();
    expect(dateLimits(visit({ min: 0, max: "tomorrow" }))).toEqual({ min: undefined, max: undefined });
    expect(dateError(visit(null), "2099-01-01", __)).toBe("");
  });

  it("says which days it takes", () => {
    expect(dateError(visit(), "2026-12-27", __)).toBe("");
    expect(dateError(visit(), "2020-01-01", __)).toBe("");
    expect(dateError(visit(), "", __)).toBe("");
    expect(dateError(visit(), "2026-12-28", __)).toBe("Choose today or an earlier date");
    expect(dateError(visit({ min: "2026-04-01" }), "2026-03-31", __)).toBe("Choose 01-04-2026 or a later date");
    expect(dateError(visit({ min: "today" }), "2026-12-26", __)).toBe("Choose today or a later date");
    expect(dateError(visit({ max: "2026-04-01" }), "2026-04-02", __)).toBe("Choose 01-04-2026 or an earlier date");
  });
});

describe("a date that starts with today", () => {
  it("is filled in when the surveyor reaches its section, not before", async () => {
    const survey = openSurvey();
    await nextTick();
    expect(survey.responses.value.visit).toBeUndefined();
    survey.nextSection();
    await nextTick();
    expect(survey.responses.value.visit).toBe("2026-12-27");
  });

  it("keeps a date the surveyor changed, and one they cleared", async () => {
    for (const given of ["2026-12-01", ""]) {
      const survey = openSurvey();
      survey.responses.value = { visit: given };
      survey.activeSectionIndex.value = 1;
      await nextTick();
      expect(survey.responses.value.visit).toBe(given);
    }
  });

  it("waits for a hidden question to be shown", async () => {
    const survey = openSurvey(visit(RULES, { conditional_logic: { depends_on: "name", equals: "Asha" } }));
    survey.isFullForm.value = true; // shows hidden questions too
    survey.activeSectionIndex.value = 1;
    await nextTick();
    expect(survey.responses.value.visit).toBeUndefined();
    survey.isFullForm.value = false;
    survey.responses.value.name = "Asha";
    await nextTick();
    expect(survey.responses.value.visit).toBe("2026-12-27");
  });

  it("does not make a draft of a survey that was only opened", async () => {
    await db.responses.clear();
    const survey = openSurvey(visit(RULES, { section_code: "s1" }));
    await nextTick();
    expect(survey.responses.value.visit).toBe("2026-12-27");
    await survey.saveDraftLocally();
    expect(await db.responses.count()).toBe(0);
    survey.responses.value.name = "Asha";
    await survey.saveDraftLocally();
    expect((await db.responses.toArray())[0].responses).toEqual({ visit: "2026-12-27", name: "Asha" });
    await db.responses.clear();
  });
});

describe("a date outside the limits", () => {
  it("holds the surveyor at Next and Submit until it is changed", () => {
    const survey = openSurvey();
    survey.activeSectionIndex.value = 1;
    survey.responses.value = { visit: "2027-01-01" };
    expect(survey.validateCurrentSection()).toBe(false);
    expect(survey.validationErrors.value.visit).toBe("आज या उससे पहले की तारीख चुनें"); // the app starts in Hindi
    survey.responses.value.visit = "2026-12-26";
    expect(survey.validateCurrentSection()).toBe(true);
  });

  it("is greyed out in the calendar, in a card of its own and in a group", () => {
    const own = mount(QuestionCard, { props: { question: visit(), modelValue: "" } });
    const group = { group_code: "g", group_title: "Visit", questions: [visit()] };
    const grouped = mount(GroupedQuestionCard, { props: { group, responses: {}, validationErrors: {} } });
    for (const card of [own, grouped]) {
      const box = card.get('input[type="date"]');
      expect(box.attributes("max")).toBe("2026-12-27");
      expect(box.attributes("min")).toBeUndefined();
      card.unmount();
    }
  });
});
