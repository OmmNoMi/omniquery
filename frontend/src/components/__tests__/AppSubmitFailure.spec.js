import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { effectScope, nextTick } from "vue";

// What the surveyor sees when an interview cannot be stored (#32) or uploaded for a lost session
// (#33). Only the server is faked, at frappe-ui's call(); the app, its views and IndexedDB are real.
let batchPush;
let draftReply;
vi.mock("frappe-ui", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    call: vi.fn(async (method, args) => {
      if (method === "omniquery.api.survey.get_bootstrap_data") return { is_unassigned: false, templates: [] };
      if (method === "omniquery.api.sync.batch_push") return batchPush(args.submissions);
      if (method === "omniquery.api.sync.sync_draft") return draftReply;
      return {};
    }),
  };
});

import { toast } from "frappe-ui";
import App from "../../App.vue";
import { db, SYNCED, NOT_SYNCED } from "../../services/db";
import { useTranslation } from "../../composables/useTranslation";
import { useWAL } from "../../composables/useWAL";
import { closeApp } from "../../test/closeApp";
import { setLanguages } from "../../../test/support/languages";

const template = {
  name: "TMPL-TEST",
  title: "Test Survey",
  version: 1,
  sections: [{ section_code: "sec_1", section_title: "Section 1", questions: [{ question_code: "q_name", label_en: "Name" }] }],
};
const text = () => document.body.textContent;
const button = (label) => [...document.body.querySelectorAll("button")].find((b) => b.textContent.trim() === label);

async function settle() {
  await flushPromises();
  await vi.waitFor(() => {
    if (text().includes("Loading surveys")) throw new Error("still loading");
  });
  await flushPromises();
}

describe("App alerts for an interview that did not get through", () => {
  let wrapper;

  beforeEach(async () => {
    setLanguages(useTranslation(), "en");
    await Promise.all([db.wal.clear(), db.responses.clear(), db.templates.clear()]);
    batchPush = vi.fn(async (subs) => ({ results: subs.map((s) => ({ idempotency_key: s.idempotency_key, status: "SUCCESS" })) }));
    draftReply = { status: "SUCCESS" };
    window.history.replaceState({}, "", "/omniquery");
    window.scrollTo = vi.fn();
    wrapper = mount(App, { attachTo: document.body });
    await settle();
  });
  afterEach(() => {
    closeApp(wrapper);
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  async function fillSurvey() {
    const s = wrapper.vm.s;
    s.activeTemplate = template;
    s.currentDraftId = "OQS-TEST-SUBMIT";
    s.responses = { q_name: "Sunita" };
    await nextTick();
    return s;
  }

  it("keeps the answers on screen with a Try again when the device cannot store the submit (#32)", async () => {
    const s = await fillSurvey();
    const add = vi.spyOn(db.wal, "add").mockRejectedValue(new Error("QuotaExceededError"));

    await s.submitForm();
    await nextTick();

    expect(s.isSubmitted, "no success screen for an interview that was never queued").toBe(false);
    expect(s.isSubmitting, "the submit button is not left spinning").toBe(false);
    expect(s.responses).toEqual({ q_name: "Sunita" });
    expect(text()).toContain("Interview not saved");
    expect(text()).toContain("Storage may be full");

    add.mockRestore();
    button("Try again").click();
    await vi.waitFor(() => expect(s.isSubmitted).toBe(true));
    expect(s.submissionError).toBe("");
    expect(text()).not.toContain("Interview not saved");
  });

  it("stores a submitted interview as Submitted and, once the server takes it, as synced (#31)", async () => {
    const s = await fillSurvey();

    await s.submitForm();
    await vi.waitFor(async () => expect((await db.responses.get("OQS-TEST-SUBMIT"))?.synced).toBe(SYNCED));

    const row = await db.responses.get("OQS-TEST-SUBMIT");
    expect(row.status, "the row is no longer a Draft").toBe("Submitted");
    expect(row.progress_percent).toBe(100);
    expect(s.isSubmitted).toBe(true);
    await vi.waitFor(() => expect(text()).toContain("The interview has reached the server."));
    expect(text()).not.toContain("Saved on this device.");
  });

  it("keeps a submitted interview marked not synced while the server has not taken it (#31)", async () => {
    const s = await fillSurvey();
    batchPush.mockRejectedValue(Object.assign(new Error("offline"), { status: 0 }));

    await s.submitForm();
    await flushPromises();

    const row = await db.responses.get("OQS-TEST-SUBMIT");
    expect(row.status).toBe("Submitted");
    expect(row.synced).toBe(NOT_SYNCED);
    expect(text()).toContain("Saved on this device. It is sent once you are online.");
    expect(text()).not.toContain("has reached the server");
  });

  it("Sync now says the interview is still on the device when the upload fails again (#31)", async () => {
    const s = await fillSurvey();
    batchPush.mockRejectedValue(Object.assign(new Error("offline"), { status: 0 }));
    await s.submitForm();
    await flushPromises();

    await s.handleSyncSubmittedNow();
    await vi.waitFor(() => expect(text()).toContain("Not uploaded yet"));
    expect(s.isSubmissionSynced).toBe(false);
  });

  it("Sync now reports an interview another sync pass already sent as synced (#31)", async () => {
    const s = await fillSurvey();
    batchPush.mockRejectedValueOnce(Object.assign(new Error("offline"), { status: 0 }));
    await s.submitForm();
    await flushPromises();
    // a background pass, on the app's shared queue: a scope of its own lets go of it afterwards
    const scope = effectScope();
    await scope.run(() => useWAL()).syncWAL();
    scope.stop();
    expect((await db.responses.get("OQS-TEST-SUBMIT")).synced, "the background pass sent it").toBe(SYNCED);

    const warning = vi.spyOn(toast, "warning");
    const success = vi.spyOn(toast, "success");
    await s.handleSyncSubmittedNow();
    await flushPromises();
    expect(s.isSubmissionSynced).toBe(true);
    expect(warning, "no 'Not uploaded yet' for an interview on the server").not.toHaveBeenCalled();
    expect(success).toHaveBeenCalledWith("Survey synced to server successfully!");
  });

  it("asks the surveyor to sign in again when the server says the session is gone (#33)", async () => {
    const s = await fillSurvey();
    batchPush.mockRejectedValue(Object.assign(new Error("batch_push 403"), { status: 403 }));

    await s.submitForm();
    await vi.waitFor(() => expect(text()).toContain("Session expired"));

    expect(text()).toContain("Sign in again to upload 1 interview");
    expect(button("Sign in"), "a Sign in button in the alert").toBeTruthy();
  });

  it("shows no session alert when a refused submission is not a lost session", async () => {
    const s = await fillSurvey();
    batchPush.mockRejectedValue(Object.assign(new Error("batch_push 417"), { status: 417, exc_type: "ValidationError" }));

    await s.submitForm();
    await flushPromises();

    expect(s.isSubmitted).toBe(true);
    expect(text()).not.toContain("Session expired");
  });

  describe("an interview the server refuses", () => {
    const REASON = "Started by someone else";
    const refuse = (subs) => ({ results: subs.map((s) => ({ idempotency_key: s.idempotency_key, status: "REJECTED", error: REASON })) });

    it("says so with the reason on the last page, and Send again sends that interview", async () => {
      const s = await fillSurvey();
      batchPush.mockImplementationOnce(async (subs) => refuse(subs));
      await s.submitForm();
      await vi.waitFor(() => expect(text()).toContain("Interview not accepted"));
      expect(document.body.querySelector('[role="alert"]').textContent).toContain(REASON);
      expect(text()).not.toContain("Queued");
      expect(text()).not.toContain("Survey submitted");

      batchPush.mockClear();
      button("Send again").click();
      await vi.waitFor(() => expect(text()).toContain("Synced"));
      expect(batchPush.mock.calls[0][0].map((sub) => sub.idempotency_key)).toEqual(["OQS-TEST-SUBMIT"]);
      expect(text()).not.toContain("Interview not accepted");
      expect(await db.wal.count()).toBe(0);
    });

    it("stays refused, with the reason, when it is refused again", async () => {
      const s = await fillSurvey();
      batchPush.mockImplementation(async (subs) => refuse(subs));
      await s.submitForm();
      await s.handleSyncSubmittedNow();
      await flushPromises();
      expect(batchPush).toHaveBeenCalledTimes(2);
      expect(s.submissionRefusal.reason).toBe(REASON);
      expect(s.isSubmissionSynced).toBe(false);
    });

    it("is not called synced because another interview went in the same pass", async () => {
      const s = await fillSurvey();
      await db.wal.add({ wal_id: "other", status: "pending", attempts: 0, timestamp: "2026-12-27T00:00:00Z", payload_json: JSON.stringify({ idempotency_key: "OTHER", items: [] }) });
      batchPush.mockImplementation(async (subs) => ({
        results: subs.map((sub) => (sub.idempotency_key === "OTHER" ? { idempotency_key: "OTHER", status: "SUCCESS" } : refuse([sub]).results[0])),
      }));
      await s.submitForm();
      expect(s.isSubmissionSynced).toBe(false);
      expect(s.submissionRefusal.reason).toBe(REASON);
    });

    it("shows a refusal that a background pass meets while the last page is open", async () => {
      const s = await fillSurvey();
      batchPush.mockRejectedValueOnce(Object.assign(new Error("offline"), { status: 0 }));
      await s.submitForm();
      expect(s.submissionRefusal).toBe(null);
      batchPush.mockImplementation(async (subs) => refuse(subs));
      const scope = effectScope();
      await scope.run(() => useWAL()).syncWAL();
      scope.stop();
      await vi.waitFor(() => expect(text()).toContain("Interview not accepted"));
    });

    it("is not what a fault of the server reads as: it is saved, and sent by itself when the server is ready", async () => {
      const s = await fillSurvey();
      batchPush.mockImplementation(async (subs) => ({ results: subs.map((sub) => ({ idempotency_key: sub.idempotency_key, status: "SERVER_ERROR" })) }));
      await s.submitForm();
      await vi.waitFor(() => expect(text()).toContain("We will send it when the server is ready."));
      expect(text()).toContain("Saved on this device");
      for (let i = 0; i < 6; i++) await s.handleSyncSubmittedNow();
      expect(batchPush).toHaveBeenCalledTimes(7);
      expect(text()).not.toContain("Interview not accepted");
      expect(text()).not.toContain("Why it was refused");

      batchPush.mockImplementation(async (subs) => ({ results: subs.map((sub) => ({ idempotency_key: sub.idempotency_key, status: "SUCCESS" })) }));
      button("Sync Now").click();
      await vi.waitFor(() => expect(text()).toContain("Synced"));
      expect(text()).not.toContain("when the server is ready");
    });

    it("shows a fault that a background pass meets while the last page is open", async () => {
      const s = await fillSurvey();
      batchPush.mockRejectedValueOnce(Object.assign(new Error("offline"), { status: 0 }));
      await s.submitForm();
      expect(s.isServerFault).toBe(false);
      batchPush.mockRejectedValue(Object.assign(new Error("batch_push 500"), { status: 500 }));
      const scope = effectScope();
      await scope.run(() => useWAL()).syncWAL();
      scope.stop();
      await vi.waitFor(() => expect(text()).toContain("Saved on this device"));
    });

    it("is told while the survey is being filled, once, until the server takes the draft", async () => {
      const error = vi.spyOn(toast, "error");
      const s = await fillSurvey();
      draftReply = { status: "REJECTED", error: REASON };
      const alert = () => document.body.querySelector('main [role="alert"]')?.textContent || "";
      const answer = async (value) => {
        s.responses = { q_name: value };
        await new Promise((resolve) => setTimeout(resolve, 1700)); // the save and draft pauses
        await flushPromises();
      };
      await answer("Sunita D");
      expect(alert()).toContain("The server is not accepting this interview");
      expect(alert()).toContain(REASON);
      await answer("Sunita De");
      expect(error).toHaveBeenCalledTimes(1);

      draftReply = { status: "SUCCESS" };
      await answer("Sunita Devi");
      expect(alert()).toBe("");
    }, 10000);
  });
});
