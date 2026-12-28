import { describe, it, expect, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import QuestionCard from "../survey/QuestionCard.vue";
import { useTranslation } from "../../composables/useTranslation";
import doctype from "../../../../omniquery/omniquery/doctype/omniquery_template_question_reference/omniquery_template_question_reference.json";
import { setLanguages } from "../../../test/support/languages";

beforeEach(() => setLanguages(useTranslation(), "en"));

const mountCard = (question, props = {}) => mount(QuestionCard, { props: { question: { question_code: "q", label_en: "Question", ...question }, modelValue: undefined, ...props } });
const answers = (w) => w.emitted("update:modelValue")?.map(([v]) => v);
const radios = (w) => w.findAll("[role='radio']");
const button = (w, name) => w.findAll("button").find((b) => (b.attributes("aria-label") || b.text()).trim() === name);

// Every field type a template can choose must bring up a control made for it. A type with none falls
// to the plain text box, as Yes/No, Time, Long Text and GPS once did.
describe("every field type has its own control", () => {
  const types = doctype.fields.find((f) => f.fieldname === "field_type").options.split("\n").filter(Boolean);
  // on ROADMAP.md: they are features still to build
  const NOT_BUILT = ["Photo Upload", "Digital Signature"];
  // drawn by MatrixQuestionCard, not this card
  const TABLES = ["Dynamic Grid", "Matrix"];
  const TEXT = ["Text"];
  const options = ["One", "Two"];

  const isPlainText = (w) => w.findAll("input[type='text']").length === 1 && w.findAll("[role='radio'],[role='checkbox'],[role='slider'],[role='combobox'],textarea").length === 0 && !w.find("[inputmode='decimal'],[inputmode='numeric']").exists();

  it("reads the choices off the doctype", () => {
    expect(types).toEqual(expect.arrayContaining(["Text", "Long Text", "Time", "GPS Location", ...NOT_BUILT, ...TABLES]));
  });

  it.each(types.filter((t) => ![...NOT_BUILT, ...TABLES, ...TEXT].includes(t)))("%s", (field_type) => {
    expect(isPlainText(mountCard({ field_type, options })), `${field_type} is a plain text box`).toBe(false);
  });

  it.each([...NOT_BUILT, ...TEXT])("%s is still a plain text box", (field_type) => {
    expect(isPlainText(mountCard({ field_type }))).toBe(true);
  });
});

describe("a Yes/No question", () => {
  const yesNo = { control_variant: "Switch" };

  it("starts unanswered, with neither choice selected", () => {
    const w = mountCard(yesNo);
    expect(radios(w).map((r) => r.attributes("aria-label") || r.text())).toEqual([expect.stringMatching(/Yes$/), expect.stringMatching(/No$/)]);
    expect(radios(w).map((r) => r.attributes("aria-checked"))).toEqual(["false", "false"]);
  });

  it("says Yes and No in Hindi", () => {
    setLanguages(useTranslation(), "hi");
    expect(radios(mountCard(yesNo)).map((r) => r.text())).toEqual([expect.stringMatching(/हाँ$/), expect.stringMatching(/नहीं$/)]);
  });

  it("records true and false", async () => {
    const w = mountCard(yesNo);
    await radios(w)[1].trigger("click");
    await radios(w)[0].trigger("click");
    expect(answers(w)).toEqual([false, true]);
  });

  it("shows No as an answer", () => {
    expect(radios(mountCard(yesNo, { modelValue: false })).map((r) => r.attributes("aria-checked"))).toEqual(["false", "true"]);
  });

  it("shows an old draft's true and false on the question's own Yes and No", () => {
    const w = mountCard({ ...yesNo, options: ["Yes", "No"] }, { modelValue: true });
    expect(radios(w).map((r) => r.attributes("aria-checked"))).toEqual(["true", "false"]);
  });
});

describe("Time and Long Text", () => {
  it("a Time question is a time input", () => {
    expect(mountCard({ field_type: "Time" }).find("input").attributes("type")).toBe("time");
    expect(mountCard({ field_type: "Date" }).find("input").attributes("type")).toBe("date");
  });

  it("a Long Text question is a text area named by its question", async () => {
    const w = mountCard({ field_type: "Long Text" }, { errorMessage: "Required" });
    const area = w.find("textarea");
    expect(area.attributes("aria-label")).toBe("Question");
    expect(area.attributes("aria-invalid")).toBe("true");
    await area.setValue("one\ntwo");
    expect(answers(w).at(-1)).toBe("one\ntwo");
  });
});

describe("a location question", () => {
  const location = { field_type: "GPS Location" };

  it("asks for the location from its button", async () => {
    const w = mountCard(location);
    await button(w, "Capture GPS").trigger("click");
    expect(w.emitted("capture-gps")).toHaveLength(1);
  });

  it("does not ask twice while it waits, and keeps the button focusable", async () => {
    const w = mountCard(location, { gpsLocating: true });
    const b = button(w, "Capturing GPS...");
    expect(b.attributes("disabled")).toBeUndefined();
    expect(b.attributes("aria-disabled")).toBe("true");
    await b.trigger("click");
    expect(w.emitted("capture-gps")).toBeUndefined();
  });

  it("shows the location it recorded", () => {
    const w = mountCard(location, { modelValue: { latitude: 26.9124, longitude: 75.7873, accuracy: 8 } });
    expect(w.find("[role='status']").text()).toContain("26.9124, 75.7873");
  });
});
