import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Two surveyors take turns on one phone. Each sees and sends only their own interviews, and the
// other's unsent work stays on the phone until they sign in again.
vi.mock("frappe-ui", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, call: vi.fn(async (method, args) => answer(method, args)) };
});

import { call } from "frappe-ui";
import { flushPromises, mount } from "@vue/test-utils";
import { createWAL } from "../useWAL";
import { useAudioRecorder } from "../useAudioRecorder";
import { useSurvey } from "../useSurvey";
import FilledFormsModal from "../../components/dashboard/FilledFormsModal.vue";
import { useTranslation } from "../useTranslation";
import { db } from "../../services/db";
import { setLanguages } from "../../../test/support/languages";

const ASHA = "asha@example.com";
const RAVI = "ravi@example.com";
const TEMPLATE = "TMPL-1";

function answer(method, args) {
  if (method === "omniquery.api.sync.batch_push") {
    return { results: args.submissions.map((s) => ({ idempotency_key: s.idempotency_key, status: "SUCCESS" })) };
  }
  return { status: "SUCCESS" };
}
const sent = (method) => call.mock.calls.filter(([m]) => m === `omniquery.api.sync.${method}`).map(([, args]) => args);
const signIn = (user) => {
  window.frappe.user = user;
  document.cookie = `user_id=${user}`;
};
const draft = (uid, extra = {}) => ({
  response_uid: uid,
  template_name: TEMPLATE,
  status: "Draft",
  responses: { respondent_name: uid },
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
  synced: 0,
  ...extra,
});
const payload = (key) => ({ idempotency_key: key, survey_template: TEMPLATE, items: [{ question_code: "q", value: key }] });
const recording = (uid) => ({ response_uid: uid, blob: new Blob(["a"], { type: "audio/webm" }), status: "pending" });

describe("a device two surveyors share", () => {
  const booted = window.frappe.user;
  let wal;

  beforeEach(async () => {
    await Promise.all([db.wal.clear(), db.responses.clear(), db.audio_recordings.clear(), db.templates.clear()]);
    call.mockClear();
    wal = createWAL();
    signIn(ASHA);
    await db.responses.put(draft("ASHA-DRAFT"));
    await wal.queueWAL("OmniQuery Response", payload("ASHA-SENT"), false);
    await db.audio_recordings.put(recording("ASHA-SENT"));
    signIn(RAVI);
  });
  afterEach(() => signIn(booted));

  it("does not list or open the other surveyor's drafts", async () => {
    await db.responses.put(draft("RAVI-DRAFT"));
    const survey = useSurvey();
    await survey.loadActiveDrafts();
    expect(survey.allDrafts.value.map((d) => d.response_uid)).toEqual(["RAVI-DRAFT"]);

    await db.templates.put({ template_name: TEMPLATE, title: "T", schema: { template_name: TEMPLATE, sections: [], questions: [] } });
    await survey.loadTemplate(TEMPLATE, false, "ASHA-DRAFT");
    expect(survey.responses.value).toEqual({});
  });

  it("sends nothing of the other surveyor's, and sends all of it once they are back", async () => {
    await wal.updatePendingCount();
    expect(wal.pendingWALCount.value).toBe(0);
    await wal.forceSyncAll();
    expect(sent("batch_push")).toEqual([]);
    expect(sent("sync_draft")).toEqual([]);
    expect(sent("upload_response_audio")).toEqual([]);

    signIn(ASHA);
    await wal.forceSyncAll();
    expect(sent("batch_push").flatMap((a) => a.submissions.map((s) => s.idempotency_key))).toEqual(["ASHA-SENT"]);
    expect(sent("sync_draft").map((a) => a.draft.idempotency_key)).toEqual(["ASHA-DRAFT"]);
    expect(sent("upload_response_audio").map((a) => a.response_name)).toEqual(["ASHA-SENT"]);
  });

  it("keeps the other surveyor's draft when all drafts of a survey are discarded", async () => {
    await db.responses.put(draft("RAVI-DRAFT"));
    await useSurvey().discardDraft(TEMPLATE);
    expect(await db.responses.toCollection().primaryKeys()).toEqual(["ASHA-DRAFT"]);
  });

  it("lists only their own records, and says that unsent work of another account is kept", async () => {
    setLanguages(useTranslation(), "en");
    const wrapper = mount(FilledFormsModal, { props: { isOpen: false, templates: [] }, attachTo: document.body });
    await wrapper.setProps({ isOpen: true });
    await vi.waitFor(() => expect(document.body.textContent).toContain("another account"));
    expect(document.body.textContent).not.toContain("ASHA-");
    wrapper.unmount();
    await flushPromises();
  });

  it("goes by the signed-in user when the page itself was saved for someone else", async () => {
    window.frappe.user = ASHA; // the page opened offline is Asha's; the browser is signed in as Ravi
    const survey = useSurvey();
    await survey.loadActiveDrafts();
    expect(survey.allDrafts.value).toEqual([]);
  });

  it("still shows a surveyor's own work offline, when the browser has no user cookie or a Guest one", async () => {
    window.frappe.user = ASHA;
    for (const cookie of ["user_id=; expires=Thu, 01 Jan 1970 00:00:00 GMT", "user_id=Guest"]) {
      document.cookie = cookie;
      const survey = useSurvey();
      await survey.loadActiveDrafts();
      expect(survey.allDrafts.value.map((d) => d.response_uid), cookie).toEqual(["ASHA-DRAFT"]);
    }
  });

  it("keeps work saved before records had an owner, and gives it to whoever saves it next", async () => {
    signIn("");
    await db.responses.put(draft("OLD-DRAFT"));
    expect((await db.responses.get("OLD-DRAFT")).owner).toBeUndefined();
    signIn(RAVI);
    const survey = useSurvey();
    await survey.loadActiveDrafts();
    expect(survey.allDrafts.value.map((d) => d.response_uid)).toEqual(["OLD-DRAFT"]);
    await db.responses.put(draft("OLD-DRAFT", { responses: { respondent_name: "edited" } }));
    expect((await db.responses.get("OLD-DRAFT")).owner).toBe(RAVI);
  });

  it("never sends a surveyor's interview as a Guest's", async () => {
    signIn("Guest");
    await wal.forceSyncAll();
    expect(sent("batch_push")).toEqual([]);
  });

  it("keeps an interview whole when someone else signs in before it is finished", async () => {
    await wal.queueWAL("OmniQuery Response", payload("ASHA-DRAFT"), false);
    await useAudioRecorder().saveAudioForResponse("ASHA-DRAFT", new Blob(["a"], { type: "audio/webm" }));
    const owners = [...(await db.wal.toArray()), ...(await db.audio_recordings.toArray())].map((row) => row.owner);
    expect(owners).toEqual([ASHA, ASHA, ASHA, ASHA]);
  });

  it("never hands a surveyor's record to someone else", async () => {
    await db.responses.put(draft("ASHA-DRAFT", { responses: {} }));
    await db.responses.update("ASHA-DRAFT", { synced: 1 });
    expect((await db.responses.get("ASHA-DRAFT")).owner).toBe(ASHA);
  });
});
