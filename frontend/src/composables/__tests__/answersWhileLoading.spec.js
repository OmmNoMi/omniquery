import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { db } from "../../services/db";
import { useSurvey } from "../useSurvey";

// A survey saved on the device can be answered while the server is still sending its copy. That copy
// brings new questions and leaves the surveyor's answers, draft and section as they are.

const NAME = "OQS-SLOW";
const schema = (sections, title = "Saved copy") => ({
  template_name: NAME,
  title,
  sections: sections.map((code, i) => ({ section_code: code, section_title: code, display_order: i + 1 })),
  questions: sections.map((code) => ({ question_code: "q_" + code, section_code: code, label: code, display_order: 1 })),
});

describe("answers given before the server sends the survey", () => {
  let answer;
  let survey;
  const saveOnDevice = (copy) => db.templates.put({ template_name: NAME, title: copy.title, schema: copy });
  const saveDraft = (uid, responses, code, updated_at = "2026-12-01T00:00:00.000Z") =>
    db.responses.put({ response_uid: uid, template_name: NAME, status: "Draft", responses, active_section_code: code, updated_at });
  const serverSends = async (copy) => {
    answer({ ok: true, json: async () => ({ message: { schema: copy } }) });
    await vi.waitFor(() => expect(survey.activeTemplate.value.title).toBe(copy.title));
  };

  beforeEach(async () => {
    await Promise.all([db.templates.clear(), db.responses.clear()]);
    vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => (answer = resolve))));
    survey = useSurvey();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps them, in the draft they were saved to", async () => {
    await saveOnDevice(schema(["A", "B"]));
    await survey.loadTemplate(NAME, { startNew: true });
    survey.responses.value.q_A = "typed early";
    await survey.saveDraftLocally(50);
    const draftId = survey.currentDraftId.value;

    await serverSends(schema(["A", "B"], "Server copy"));
    expect(survey.responses.value).toEqual({ q_A: "typed early" });
    expect(survey.currentDraftId.value).toBe(draftId);
    expect((await db.responses.toArray()).map((d) => d.response_uid)).toEqual([draftId]);
  });

  it("shows a draft's answers at once, and keeps a change made to them", async () => {
    await saveOnDevice(schema(["A", "B"]));
    await saveDraft("DRAFT-1", { q_A: "old", q_B: "kept" }, "B");
    await survey.loadTemplate(NAME);
    expect(survey.responses.value).toEqual({ q_A: "old", q_B: "kept" });
    expect(survey.activeSection.value.section_code).toBe("B");

    survey.responses.value.q_A = "new";
    await serverSends(schema(["A", "B"], "Server copy"));
    expect(survey.responses.value).toEqual({ q_A: "new", q_B: "kept" });
    expect(survey.currentDraftId.value).toBe("DRAFT-1");
  });

  it("keeps the surveyor on their section when the new version moves it", async () => {
    await saveOnDevice(schema(["A", "B"]));
    await survey.loadTemplate(NAME, { startNew: true });
    survey.activeSectionIndex.value = 1;
    await serverSends(schema(["NEW", "A", "B"], "Server copy"));
    expect(survey.activeSection.value.section_code).toBe("B");
  });

  it("shows a section that exists when the new version drops theirs", async () => {
    await saveOnDevice(schema(["A", "B"]));
    await survey.loadTemplate(NAME, { startNew: true });
    survey.activeSectionIndex.value = 1;
    await serverSends(schema(["A"], "Server copy"));
    expect(survey.activeSection.value.section_code).toBe("A");
  });

  it("puts the draft in its own section when the saved copy had no questions yet", async () => {
    await saveOnDevice(schema([]));
    await saveDraft("DRAFT-1", { q_B: "kept" }, "B");
    let opened = false;
    const loading = survey.loadTemplate(NAME).then(() => (opened = true));
    await vi.waitFor(() => expect(survey.activeTemplate.value?.title).toBe("Saved copy"));
    expect(opened, "waits, as there is nothing to answer").toBe(false);
    await serverSends(schema(["A", "B"], "Server copy"));
    await loading;
    expect(survey.activeSection.value.section_code).toBe("B");
    expect(survey.responses.value).toEqual({ q_B: "kept" });
  });
});
