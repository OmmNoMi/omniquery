import { describe, it, expect, beforeEach } from "vitest";
import { answerRows } from "../answerRows";
import { useTranslation } from "../../composables/useTranslation";
import { setLanguages } from "../../../test/support/languages";

const question = (question_code, label, extra = {}) => ({ question_code, label, label_en: label, section_code: "A", ...extra });
const schema = {
  sections: [{ section_code: "A" }, { section_code: "B" }],
  questions: [
    question("closing", "Q9. Closing", { section_code: "B" }),
    question("name", "Q1. Name"),
    question("apps", "Q2. Apps used", { options: ["Whatsapp", "Instagram"], options_translations: { hi: ["व्हाट्सऐप", "इंस्टाग्राम"] } }),
    question("sales", "Q3. Where do you sell?"),
    question("sales_online", "a. Online (%)"),
    question("sales_shop", "b. Shop (%)"),
    question("seasonal_turnovers", "Turnover", { field_type: "Dynamic Grid" }),
    question("activity_involvements", "Work", { field_type: "Dynamic Grid" }),
    question("place", "Place"),
    question("trained", "Trained?"),
  ],
};

describe("answerRows", () => {
  const translate = useTranslation();
  const rows = (responses, from = schema) => answerRows(from, responses, translate);
  const lines = (responses) => rows(responses)[0].lines;
  beforeEach(() => setLanguages(translate, "en"));

  it("puts answers under their questions, in the survey's order, not the order they were saved", () => {
    const got = rows({ closing: "Done", apps: ["Whatsapp", "Instagram"], name: "Rajesh" });
    expect(got.map((r) => [r.label, r.lines])).toEqual([
      ["Q1. Name", ["Rajesh"]],
      ["Q2. Apps used", ["Whatsapp", "Instagram"]],
      ["Q9. Closing", ["Done"]],
    ]);
  });

  it("shows choices in the surveyor's language", () => {
    setLanguages(translate, "hi");
    expect(lines({ apps: ["Instagram"] })).toEqual(["इंस्टाग्राम"]);
  });

  it("names a run of lettered questions once, unless its lead question is just above", () => {
    expect(rows({ sales_online: 40, sales_shop: 60 }).map((r) => r.group)).toEqual(["Q3. Where do you sell?", ""]);
    expect(rows({ sales: "Town", sales_shop: 60 }).map((r) => r.group)).toEqual(["", ""]);
  });

  it("reads a grid by its rows, columns and year, and drops no cell", () => {
    expect(
      lines({ seasonal_turnovers: { "Year 2__lean__monthly_sales": "50", "Year 2__lean__duration_months": 3, "Year 2__peak__monthly_sales": "", old_cell: 7 } })
    ).toEqual(["Year 2, Lean – Duration in months (count): 3, Monthly sales: 50", "old_cell: 7"]);
    expect(lines({ activity_involvements: { selling__involvement: "Regular", selling__hired_count: 0 } })).toEqual([
      "Selling / Marketing – Involvement: Regular, Hired help #: 0",
    ]);
  });

  it("reads a location and a yes or no, and leaves out blanks but not 0", () => {
    expect(lines({ place: { latitude: 26.9124, longitude: 0 } })).toEqual(["26.9124, 0.0000"]);
    expect(lines({ trained: false })).toEqual(["No"]);
    expect(lines({ trained: 0 })).toEqual(["0"]);
    expect(rows({ name: "", apps: [], seasonal_turnovers: {}, place: null })).toEqual([]);
  });

  it("keeps an answer whose question, or whole survey, is not on the device, under its code", () => {
    expect(rows({ gone: "x", name: "Rajesh" }).map((r) => [r.label, r.known])).toEqual([["Q1. Name", true], ["gone", false]]);
    expect(rows({ gone: ["x", { a: 1 }] }, null)).toMatchObject([{ label: "gone", lines: ["x", "a: 1"] }]);
  });
});
