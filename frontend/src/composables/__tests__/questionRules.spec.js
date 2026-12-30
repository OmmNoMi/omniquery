import { describe, expect, it } from "vitest";
import { useSurvey } from "../useSurvey";
import { limitsInWords, numberError } from "../../utils/numberRules";

// Limits on a number were shown but never checked, and a question asked only after one of several
// answers stayed hidden as soon as two were picked.
const __ = (text, args = []) => text.replace(/\{(\d)\}/g, (_, i) => args[i]);
const age = (validation_rules, extra = {}) => ({ question_code: "age", section_code: "s1", field_type: "Integer", validation_rules, ...extra });

function openSurvey(...questions) {
  const survey = useSurvey();
  survey.activeTemplate.value = { name: "TMPL-RULES", sections: [{ section_code: "s1" }, { section_code: "s2" }], questions };
  return survey;
}

describe("the limits of a number", () => {
  it("says which numbers it takes", () => {
    for (const [rules, value, message] of [
      [{ min: 0, max: 120 }, 121, "Enter a number from 0 to 120"],
      [{ min: 0, max: 120 }, "-1", "Enter a number from 0 to 120"],
      [{ min: 1 }, 0, "Enter 1 or more"],
      [{ max: 5 }, 6, "Enter 5 or less"],
      [{ min: 0, max: 120 }, 0, ""],
      [{ min: 0, max: 120 }, 120, ""],
      [{ min: 1 }, "", ""],
      [{ min: 1 }, null, ""],
      [null, 5, ""],
    ]) {
      expect(numberError(age(rules), value, __)).toBe(message);
    }
    expect(numberError(age({ min: 1 }, { field_type: "Text" }), 0, __)).toBe("");
  });

  it("stops Next until the number fits", () => {
    const survey = openSurvey(age({ max: 120 }));
    survey.responses.value.age = 500;
    expect(survey.nextSection()).toBe(false);
    survey.responses.value.age = 50;
    expect(survey.nextSection()).toBe(true);
  });

  it("are said in words", () => {
    expect(limitsInWords(age({ min: 0, max: 7 }), __)).toBe("Lowest: 0, Highest: 7");
    expect(limitsInWords({ validation_rules: { max: "today" } }, __)).toBe("Highest: Today");
    expect(limitsInWords(age(null), __)).toBe(null);
  });
});

describe("ask only if", () => {
  const well = (conditional_logic) => ({ question_code: "well", section_code: "s1", field_type: "Text", is_mandatory: 1, conditional_logic });
  const asked = (logic, sources) => {
    const survey = openSurvey({ question_code: "sources", section_code: "s1", field_type: "Multiple Choice (Checkbox)" }, well(logic));
    survey.responses.value.sources = sources;
    return survey.activeQuestions.value.some((q) => q.question_code === "well");
  };

  it("counts each answer of a question with several", () => {
    expect(asked({ depends_on: "sources", equals: "Well" }, ["Tap", "Well"])).toBe(true);
    expect(asked({ depends_on: "sources", equals: "Well" }, ["Tap"])).toBe(false);
    expect(asked({ depends_on: "sources", equals: "Well" }, [])).toBe(false);
    expect(asked({ depends_on: "sources", in: ["Well", "River"] }, ["Tap", "River"])).toBe(true);
    expect(asked({ depends_on: "sources", equals: "Well" }, "Well")).toBe(true);
    expect(asked({ depends_on: "sources", equals: "Well" }, undefined)).toBe(false);
  });
});
