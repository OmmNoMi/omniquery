import { describe, it, expect, beforeEach, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import QuestionCard from "../survey/QuestionCard.vue";
import { useTranslation } from "../../composables/useTranslation";
import doctype from "../../../../omniquery/omniquery/doctype/omniquery_template_question_reference/omniquery_template_question_reference.json";
import { setLanguages } from "../../../test/support/languages";
import { db } from "../../services/db";
import { hasCamera, pickPicture, shrinkPicture } from "../../utils/picture";

// a browser's file picker, picture decoder and canvas, which the test page has none of
vi.mock("../../utils/picture", () => ({ hasCamera: vi.fn(() => true), pickPicture: vi.fn(), shrinkPicture: vi.fn(), canvasPicture: vi.fn() }));

beforeEach(() => setLanguages(useTranslation(), "en"));

const mountCard = (question, props = {}) => mount(QuestionCard, { props: { question: { question_code: "q", label_en: "Question", ...question }, modelValue: undefined, ...props } });
const answers = (w) => w.emitted("update:modelValue")?.map(([v]) => v);
const radios = (w) => w.findAll("[role='radio']");
const button = (w, name) => w.findAll("button").find((b) => (b.attributes("aria-label") || b.text()).trim() === name);

// Every field type a template can choose must bring up a control made for it. A type with none falls
// to the plain text box, as Yes/No, Time, Long Text and GPS once did.
describe("every field type has its own control", () => {
  const types = doctype.fields.find((f) => f.fieldname === "field_type").options.split("\n").filter(Boolean);
  // drawn by MatrixQuestionCard, not this card
  const TABLES = ["Dynamic Grid", "Matrix"];
  const TEXT = ["Text"];
  const options = ["One", "Two"];

  const isPlainText = (w) => w.findAll("input[type='text']").length === 1 && w.findAll("[role='radio'],[role='checkbox'],[role='slider'],[role='combobox'],textarea").length === 0 && !w.find("[inputmode='decimal'],[inputmode='numeric']").exists();

  it("reads the choices off the doctype", () => {
    expect(types).toEqual(expect.arrayContaining(["Text", "Long Text", "Time", "GPS Location", "Photo Upload", "Digital Signature", ...TABLES]));
  });

  it.each(types.filter((t) => ![...TABLES, ...TEXT].includes(t)))("%s", (field_type) => {
    expect(isPlainText(mountCard({ field_type, options })), `${field_type} is a plain text box`).toBe(false);
  });

  it.each(TEXT)("%s is still a plain text box", (field_type) => {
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

describe("a photo question", () => {
  const photo = { field_type: "Photo Upload" };
  const taken = new Blob(["small"], { type: "image/webp" });
  // the picture goes through fake-indexeddb, which answers on timers
  const settle = async () => {
    await new Promise((done) => setTimeout(done, 30));
    await flushPromises();
  };

  beforeEach(async () => {
    await db.answer_files.clear();
    hasCamera.mockReturnValue(true);
    pickPicture.mockReset().mockResolvedValue(new Blob(["big"], { type: "image/jpeg" }));
    shrinkPicture.mockReset().mockResolvedValue(taken);
  });

  it("keeps the smaller picture on the device and answers with its name", async () => {
    const w = mountCard(photo);
    await button(w, "Take photo").trigger("click");
    await settle();
    expect(pickPicture).toHaveBeenCalledWith({ camera: true });
    const [answer] = answers(w);
    expect(answer).toEqual({ file: expect.stringMatching(/^[0-9a-f-]{36}\.webp$/) });
    expect(await db.answer_files.get(answer.file)).toMatchObject({ status: "pending", kind: "photo" });
  });

  it("offers the camera only where there is one, and always the pictures", () => {
    expect(button(mountCard(photo), "Choose a photo")).toBeTruthy();
    hasCamera.mockReturnValue(false);
    const w = mountCard(photo);
    expect(button(w, "Take photo")).toBeUndefined();
    expect(button(w, "Choose a photo")).toBeTruthy();
  });

  it("leaves the answer alone when the surveyor closes the camera", async () => {
    pickPicture.mockResolvedValue(null);
    const w = mountCard(photo);
    await button(w, "Take photo").trigger("click");
    await settle();
    expect(answers(w)).toBeUndefined();
    expect(w.find("[role='alert']").exists()).toBe(false);
  });

  it("says so when the picture cannot be read", async () => {
    shrinkPicture.mockRejectedValue(new Error("no decoder"));
    const w = mountCard(photo);
    await button(w, "Choose a photo").trigger("click");
    await settle();
    expect(answers(w)).toBeUndefined();
    expect(w.find("[role='alert']").text()).toContain("This picture could not be used");
  });

  it("shows the photo, and takes it away on Remove", async () => {
    await db.answer_files.add({ file: "a.webp", kind: "photo", blob: taken, status: "pending", created_at: "2027-01-01" });
    const w = mountCard(photo, { modelValue: { file: "a.webp" } });
    await settle();
    expect(w.find("img").attributes("alt")).toBe("Photo: Question");
    await button(w, "Remove photo").trigger("click");
    expect(answers(w)).toEqual([""]);
  });

  it("says when the photo is on another device", async () => {
    const w = mountCard(photo, { modelValue: { file: "elsewhere.webp" } });
    await settle();
    expect(w.text()).toContain("not on this device");
    expect(button(w, "Retake photo")).toBeTruthy();
  });
});

describe("a signature question", () => {
  const signature = { field_type: "Digital Signature" };

  it("has a pad to sign on and a typed name for anyone who cannot", async () => {
    const w = mountCard(signature);
    expect(w.find("canvas").attributes("aria-label")).toContain("Sign here");
    await button(w, "Type the name instead").trigger("click");
    await w.find("input[type='text']").setValue("Asha Devi");
    expect(answers(w).at(-1)).toBe("Asha Devi");
  });

  it("opens a typed name as text", () => {
    const w = mountCard(signature, { modelValue: "Asha Devi" });
    expect(w.find("input[type='text']").element.value).toBe("Asha Devi");
    expect(w.find("canvas").exists()).toBe(false);
  });
});
