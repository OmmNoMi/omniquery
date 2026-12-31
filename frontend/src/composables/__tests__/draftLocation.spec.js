import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";

// A draft keeps where its interview happened, or why that is not known, through a reload, and every
// sync of it sends the same (#133). The server is faked at frappe-ui's call().
let server;
vi.mock("frappe-ui", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, call: vi.fn(async (method, args) => server(method, args)) };
});

import { useSurveyApp } from "../useSurveyApp";
import { createWAL } from "../useWAL";
import { db, NOT_SYNCED } from "../../services/db";
import { fakeGeolocation, positionError } from "../../test/geolocation";

const NAME = "TMPL-PLACE";
const ID = "OQS-PLACE-1";
const FIX = { latitude: 26.9124, longitude: 75.7873, accuracy: 8 };
const schema = {
  // as the device saves it: a survey from the server has a template_name and no name
  template_name: NAME,
  title: "Place",
  version: 3,
  sections: [{ section_code: "s1", section_title: "Where" }],
  questions: [
    { question_code: "q_name", section_code: "s1", label_en: "Name" },
    { question_code: "q_loc", section_code: "s1", label_en: "Location", field_type: "GPS Location" },
  ],
};

let wrapper, restore, sent;
const lastSent = () => sent.filter((d) => d.idempotency_key === ID).at(-1);
const stored = () => db.responses.get(ID);

function mountApp() {
  let app;
  wrapper = mount(defineComponent({ setup: () => ((app = useSurveyApp()), () => h("div")) }));
  return app;
}

// the page as the surveyor finds it after a reload
async function reload() {
  wrapper.unmount();
  const app = mountApp();
  await flushPromises();
  await app.selectSurvey(NAME, { draftId: ID });
  await nextTick();
  return app;
}

async function interview() {
  const app = mountApp();
  await flushPromises();
  app.activeTemplate.value = schema;
  app.currentDraftId.value = ID;
  await nextTick();
  app.setResponse("q_name", "Sunita");
  await vi.waitFor(async () => expect(await stored()).toBeTruthy());
  return app;
}

beforeEach(async () => {
  await Promise.all([db.responses.clear(), db.wal.clear(), db.templates.clear()]);
  await db.templates.put({ template_name: NAME, title: "Place", version: 3, schema });
  sent = [];
  server = async (method, args) => {
    if (method === "omniquery.api.sync.sync_draft") sent.push(args.draft);
    return method.includes("sync") ? { status: "SUCCESS" } : {};
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  window.scrollTo = vi.fn();
});
afterEach(() => {
  restore?.();
  wrapper?.unmount();
  vi.restoreAllMocks();
});

describe("the location of a draft (#133)", () => {
  it.each([
    ["a fix", { ...FIX }, { gps_latitude: FIX.latitude, gps_longitude: FIX.longitude, gps_accuracy: 8, gps_status: "Captured" }],
    ["a refusal", positionError(1), { gps_latitude: null, gps_status: "Denied" }],
    ["a timeout", positionError(3), { gps_latitude: null, gps_status: "Timed out" }],
  ])("is sent after a reload: %s", async (_, answer, expected) => {
    const app = await interview();
    restore = fakeGeolocation(answer);
    app.captureLocation("q_loc");
    await vi.waitFor(async () => expect((await stored()).gps?.status).toBe(expected.gps_status));

    const resumed = await reload();
    resumed.setResponse("q_name", "Sunita Devi");
    await nextTick();
    await resumed.goHome();

    expect(lastSent()).toMatchObject(expected);
  });

  // Start new survey on the list, and Fill another on the page after sending
  it.each([
    ["from the list", (app) => app.selectSurvey(NAME, { startNew: true })],
    ["after sending", (app) => app.resetSurvey()],
  ])("does not follow the surveyor into another interview %s", async (_, another) => {
    const app = await interview();
    restore = fakeGeolocation(positionError(1));
    app.captureLocation("q_loc");
    await vi.waitFor(async () => expect((await stored()).gps?.status).toBe("Denied"));

    const resumed = await reload();
    await another(resumed);
    await nextTick();
    const next = resumed.currentDraftId.value;
    resumed.setResponse("q_name", "Radha");
    await resumed.goHome();

    expect(next).not.toBe(ID);
    expect(sent.filter((d) => d.idempotency_key === next).at(-1)).toMatchObject({ gps_latitude: null, gps_status: "Not captured" });
  });
});

describe("a draft sent in the background", () => {
  const send = async (draft) => {
    await db.responses.put({ response_uid: ID, template_name: NAME, status: "Draft", synced: NOT_SYNCED, created_at: "2026-12-01T00:00:00Z", ...draft });
    await createWAL().syncAllDrafts();
    return lastSent();
  };

  it("carries its location, its version and its questions' labels", async () => {
    const draft = await send({ responses: { q_name: "Sunita" }, gps: { status: "Denied" }, template_version: 2 });
    expect(draft).toMatchObject({ gps_status: "Denied", template_version: 2 });
    expect(draft.items).toEqual([{ question_code: "q_name", question_label: "Name", value: "Sunita" }]);
  });

  it("finds the location among the answers of a draft saved before it was kept", async () => {
    expect(await send({ responses: { q_loc: FIX } })).toMatchObject({ gps_latitude: FIX.latitude, gps_status: "Captured", template_version: 3 });
  });

  it("still goes when this device no longer has the survey", async () => {
    await db.templates.clear();
    expect(await send({ responses: { q_name: "Sunita" } })).toMatchObject({ survey_template: NAME, items: [{ question_code: "q_name", value: "Sunita" }] });
  });
});
