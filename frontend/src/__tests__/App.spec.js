import { describe, it, expect, beforeEach, afterEach, vi, onTestFinished } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { nextTick, watch } from "vue";

// Only the server is faked: the real session, views and IndexedDB run, so this catches the shell
// wiring (#46) that a file-shape guard cannot, such as a session whose refs never unwrap
// what get_bootstrap_data returns; a test may swap it before mounting
const assigned = {
  is_unassigned: false,
  templates: [
    { name: "OQS-WATER", title: "Water Access Survey", project: "P-1", project_name: "Village Water", version: 1, schema: { sections: [] } },
    { name: "OQS-SHG", title: "SHG Income Survey", project: "P-1", project_name: "Village Water", version: 1, schema: { sections: [] } },
  ],
};
let bootstrap = assigned;
// get_schema by template name, as the server answers it; a slug is resolved only by the page (omniquery.py)
const schemas = {
  "OQS-WATER": {
    template_name: "OQS-WATER",
    title: "Water Access Survey",
    project: "P-1",
    sections: [{ section_code: "s1", section_title: "Water source" }],
    questions: [{ question_code: "q_source", section_code: "s1", field_type: "Data", label_en: "Main source" }],
  },
  // a required question, an optional one and another required one, for where a survey opens (#20)
  "OQS-INTAKE": {
    template_name: "OQS-INTAKE",
    title: "Enterprise Intake",
    project: "P-1",
    sections: [{ section_code: "s1", section_title: "Enterprise" }],
    questions: [
      { question_code: "q_name", section_code: "s1", field_type: "Data", label_en: "Enterprise name", is_mandatory: 1 },
      { question_code: "q_note", section_code: "s1", field_type: "Data", label_en: "Notes" },
      { question_code: "q_village", section_code: "s1", field_type: "Data", label_en: "Village", is_mandatory: 1 },
    ],
  },
  // a required range question a surveyor can answer 0, then another required one (#21)
  "OQS-YEARS": {
    template_name: "OQS-YEARS",
    title: "SHG Membership",
    project: "P-1",
    sections: [{ section_code: "s1", section_title: "Membership", is_mandatory: 1 }],
    questions: [
      // the label names no unit, so the one shown comes from the validation rules
      { question_code: "q_years", section_code: "s1", field_type: "Range", label_en: "Time in the SHG", is_mandatory: 1, validation_rules: { min: 0, max: 7, unit: "Years" } },
      { question_code: "q_village", section_code: "s1", field_type: "Data", label_en: "Village", is_mandatory: 1 },
    ],
  },
  // three sections, the first with a required question, to move between
  "OQS-SECTIONS": {
    template_name: "OQS-SECTIONS",
    title: "Village Profile",
    project: "P-1",
    sections: [{ section_code: "s1", section_title: "People" }, { section_code: "s2", section_title: "Work" }, { section_code: "s3", section_title: "Money" }],
    questions: [
      { question_code: "q_person", section_code: "s1", field_type: "Data", label_en: "Person", is_mandatory: 1 },
      { question_code: "q_job", section_code: "s2", field_type: "Data", label_en: "Job" },
      { question_code: "q_farm", section_code: "s2", field_type: "Data", label_en: "Farm" },
      { question_code: "q_income", section_code: "s3", field_type: "Data", label_en: "Income" },
    ],
  },
  "OQS-ONE-BY-ONE": {
    template_name: "OQS-ONE-BY-ONE",
    title: "Household Roster",
    project: "P-1",
    presentation_mode: "One-by-One Focus Popup",
    sections: [{ section_code: "s1", section_title: "Household" }],
    questions: [{ question_code: "q_head", section_code: "s1", field_type: "Data", label_en: "Head of household", is_mandatory: 1 }],
  },
};

// a promise by template name holds that survey's get_schema until it resolves, as a slow server does
const slowSchema = {};

async function answerCall(method, args) {
  if (method === "omniquery.api.survey.get_bootstrap_data") return bootstrap;
  if (method === "omniquery.api.survey.get_schema") await slowSchema[args.template_name];
  if (method === "omniquery.api.survey.get_schema") return schemas[args.template_name] ?? null;
  return {};
}

vi.mock("frappe-ui", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    call: vi.fn(answerCall),
  };
});

import { call } from "frappe-ui";
import App from "../App.vue";
import { db } from "../services/db";
import { useTranslation } from "../composables/useTranslation";
import { useAudioRecorder } from "../composables/useAudioRecorder";
import { fakeMicrophone, micError } from "../test/microphone";
import { fakeScreen } from "../test/matchMedia";
import { closeApp } from "../test/closeApp";
import { setLanguages } from "../../test/support/languages";
import { hindiMessages } from "../../test/support/poMessages";

const surveyTitles = () => Array.from(document.body.querySelectorAll("h2")).map((h) => h.textContent.trim());

// the session reads IndexedDB before it asks the server, so wait for the loading screen to go
async function settle() {
  await flushPromises();
  await vi.waitFor(() => {
    if (document.body.textContent.includes(useTranslation().__("Loading surveys & workspace..."))) throw new Error("still loading");
  });
  await flushPromises();
  await new Promise(requestAnimationFrame); // frappe-ui looks for [autofocus] a frame after a dialog opens
}

describe("App shell (#46)", () => {
  let wrapper;

  beforeEach(async () => {
    bootstrap = assigned;
    setLanguages(useTranslation(), "en");
    await db.templates.clear();
    await db.responses.clear();
    window.history.replaceState({}, "", "/omniquery");
    window.scrollTo = vi.fn();
  });
  afterEach(() => {
    closeApp(wrapper);
    document.body.innerHTML = "";
    delete window.frappe;
  });

  it("leaves the loading screen and lists the surveys", async () => {
    wrapper = mount(App, { attachTo: document.body });
    expect(document.body.textContent).toContain("Loading surveys");
    await settle();
    expect(document.body.textContent).not.toContain("Loading surveys");
    expect(surveyTitles()).toEqual(expect.arrayContaining(["Water Access Survey", "SHG Income Survey"]));
  });

  it("keeps the search when the catalog is left and reopened", async () => {
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    const search = () => document.body.querySelector("input[placeholder='Search surveys...']");
    search().value = "income";
    search().dispatchEvent(new Event("input"));
    await nextTick();
    expect(surveyTitles()).not.toContain("Water Access Survey");

    wrapper.vm.s.openProjectPage("P-1");
    await settle();
    expect(search(), "catalog unmounted on the project page").toBeNull();
    wrapper.vm.s.closeProjectPage();
    await settle();

    expect(search().value).toBe("income");
    expect(surveyTitles()).toContain("SHG Income Survey");
    expect(surveyTitles()).not.toContain("Water Access Survey");
  });

  it("opens the sync queue drawer and hands over to saved responses", async () => {
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    const drawerOpen = () => document.body.textContent.includes("Sync all records now");

    wrapper.vm.s.showWALDrawer = true;
    await nextTick();
    expect(drawerOpen(), "drawer opens").toBe(true);
    await settle();

    const viewSaved = Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent.includes("View saved responses"));
    viewSaved.click();
    await settle();
    expect(drawerOpen(), "drawer closes").toBe(false);
    expect(wrapper.vm.s.showFilledFormsModal, "saved responses open").toBe(true);
  });

  it("closes only the topmost dialog on Escape", async () => {
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    wrapper.vm.s.showWALDrawer = true;
    await nextTick();
    wrapper.vm.s.showFilledFormsModal = true;
    await settle();

    document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(wrapper.vm.s.showFilledFormsModal, "top dialog closes").toBe(false);
    expect(wrapper.vm.s.showWALDrawer, "the one beneath stays open").toBe(true);
  });

  it("tells the surveyor in a frappe-ui toast when a survey is not on the device", async () => {
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    const offline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      await wrapper.vm.s.selectSurvey("OQS-NOT-DOWNLOADED");
      await vi.waitFor(() => {
        const toast = [...document.body.querySelectorAll("li")].find((li) => li.textContent.includes("not yet downloaded on your device"));
        expect(toast, "no toast rendered").toBeTruthy();
      });
    } finally {
      offline.mockRestore();
    }
  });

  it("shows an unassigned surveyor the ask-your-supervisor note, not an empty catalog", async () => {
    bootstrap = { is_unassigned: true, templates: [] };
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    expect(document.body.textContent).toContain("You are not assigned to a project yet");
    expect(document.body.querySelector("input[placeholder='Search surveys...']"), "no search over nothing").toBeNull();
    expect(document.body.textContent).not.toContain("No active surveys available");
  });
});

// What the app shows, read from the page as a surveyor sees it
function shownView() {
  if (document.body.querySelector("input[placeholder='Search surveys...']")) return "catalog";
  const heading = document.body.querySelector("main h1, main h2, main h3");
  return heading ? heading.textContent.trim() : "";
}

// The session history as a browser keeps it. happy-dom's test window has no browser frame, so its
// history.back() does nothing: record each entry the app pushes or replaces, and go Back as a
// browser does, to the entry before, with the URL and state the app gave it
let entries = [];
let shown = 0;
const { pushState, replaceState } = window.history;
function recordHistory() {
  vi.spyOn(window.history, "pushState").mockImplementation((state, _title, url) => {
    pushState.call(window.history, state, "", url);
    entries.splice(++shown, Infinity, { state: structuredClone(state), url: window.location.pathname });
  });
  vi.spyOn(window.history, "replaceState").mockImplementation((state, _title, url) => {
    replaceState.call(window.history, state, "", url);
    entries[shown] = { state: structuredClone(state), url: window.location.pathname };
  });
  // the app's own moves land later, as a browser's do
  vi.spyOn(window.history, "go").mockImplementation((by) => void setTimeout(() => travel(by)));
}
function travel(by) {
  shown += by;
  const { state, url } = entries[shown];
  replaceState.call(window.history, state, "", url);
  // happy-dom's PopStateEvent is a plain Event that drops `state`; a browser's carries the entry's
  window.dispatchEvent(Object.defineProperty(new Event("popstate"), "state", { value: state }));
}
async function goBack(by = -1) {
  travel(by);
  await settle();
}
const goForward = () => goBack(1);

// A deep link as the portal page boots it: the path, plus the IDs omniquery.py resolved from it
function openLink(path, boot = {}) {
  replaceState.call(window.history, null, "", path);
  entries = [{ state: null, url: path }];
  shown = 0;
  window.frappe = { user: "surveyor@ommnomi.test", initial_project_id: "", initial_survey_id: "", messages: { hi: hindiMessages() }, ...boot };
}

describe("Back and Forward show the page each entry was (#38)", () => {
  let wrapper;

  beforeEach(async () => {
    bootstrap = assigned;
    setLanguages(useTranslation(), "en");
    await db.templates.clear();
    await db.responses.clear();
    window.scrollTo = vi.fn();
    recordHistory();
  });
  afterEach(() => {
    closeApp(wrapper);
    document.body.innerHTML = "";
    delete window.frappe;
    vi.restoreAllMocks();
  });

  it("opens a project link, and Back from a survey opened there returns to the project, then the catalog", async () => {
    openLink("/omniquery/project/P-1", { initial_project_id: "P-1" });
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    expect(shownView()).toBe("Village Water");

    await wrapper.vm.s.selectSurvey("OQS-WATER");
    await settle();
    expect(document.body.textContent).toContain("Water source");
    expect(document.title).toBe("Water Access Survey · OmniQuery");

    await goBack();
    expect(shownView(), "Back from the survey").toBe("Village Water");
    expect(document.title).toBe("Village Water · OmniQuery");

    wrapper.vm.s.closeProjectPage();
    await settle();
    expect(shownView()).toBe("catalog");
    expect(document.title).toBe("OmniQuery");
    await goBack();
    expect(shownView(), "Back from the catalog the project page led to").toBe("Village Water");
  });

  it("comes back to a survey opened by its slug under the name the server resolved", async () => {
    openLink("/omniquery/water-access", { initial_survey_id: "OQS-WATER" });
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    expect(document.body.textContent).toContain("Water source");
    expect(window.location.pathname, "the first entry records the resolved name").toBe("/omniquery/OQS-WATER");

    await wrapper.vm.s.goHome();
    await settle();
    expect(shownView()).toBe("catalog");

    window.frappe.initial_survey_id = ""; // Back reads the entry, not what the page booted
    await goBack();
    expect(document.body.textContent, "Back to the slug link").toContain("Water source");
    expect(wrapper.vm.s.activeTemplate?.template_name).toBe("OQS-WATER");
  });

  it("reads an entry with no state from its path: the offline shell boots no IDs", async () => {
    openLink("/omniquery/project/P-1");
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    expect(shownView()).toBe("Village Water");
    expect(window.location.pathname).toBe("/omniquery/project/P-1");
  });
});

describe("a link to a version that was replaced", () => {
  const OLD = "OQS-WATER-OLD";
  const NEW = "OQS-WATER";
  let wrapper;
  const sameSurvey = { ...schemas[NEW], template_name: OLD, sections: [{ section_code: "s1", section_title: "Old water source" }] };
  const draft = (id, template_name, answer) =>
    db.responses.put({ response_uid: id, template_name, status: "Draft", synced: 0, responses: { q_source: answer }, updated_at: "2026-12-01T00:00:00Z" });
  const open = async (path = OLD) => {
    openLink(`/omniquery/${path}`, { initial_survey_id: path });
    wrapper = mount(App, { attachTo: document.body });
    await settle();
  };
  const opened = () => wrapper.vm.s.activeTemplate?.template_name;
  const address = () => window.location.pathname;

  beforeEach(async () => {
    bootstrap = { ...assigned, templates: assigned.templates.map((t) => (t.name === NEW ? { ...t, version: 2, replaces: [OLD] } : t)) };
    schemas[OLD] = sameSurvey;
    setLanguages(useTranslation(), "en");
    await db.templates.clear();
    await db.responses.clear();
    window.scrollTo = vi.fn();
    recordHistory();
  });
  afterEach(() => {
    delete schemas[OLD];
    closeApp(wrapper);
    document.body.innerHTML = "";
    delete window.frappe;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("starts a new interview on the version in use, and the address says so", async () => {
    await open();
    expect(opened()).toBe(NEW);
    expect(address()).toBe(`/omniquery/${NEW}`);
    expect(entries, "Back does not return to the old link").toHaveLength(1);
  });

  it("does so offline, and the list then leaves the old copy out", async () => {
    await db.templates.bulkPut([
      { template_name: OLD, title: "Water Access Survey", project: "P-1", version: 1, schema: sameSurvey },
      { template_name: NEW, title: "Water Access Survey", project: "P-1", version: 2, replaces: [OLD], schema: schemas[NEW] },
    ]);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    call.mockRejectedValue(new Error("offline"));
    onTestFinished(() => call.mockImplementation(answerCall));
    await open();
    expect(opened()).toBe(NEW);
    expect(wrapper.vm.s.availableTemplates.map((t) => t.name)).toEqual([NEW]);
  });

  it("goes back to answers begun on the old version, there", async () => {
    await draft("d-old", OLD, "Well");
    await open();
    expect(opened()).toBe(OLD);
    expect(address()).toBe(`/omniquery/${OLD}`);
    expect(wrapper.vm.s.responses.q_source).toBe("Well");
  });

  it("goes back to answers begun on the version in use", async () => {
    await draft("d-new", NEW, "River");
    await open();
    expect(opened()).toBe(NEW);
    expect(wrapper.vm.s.responses.q_source).toBe("River");
  });

  it("opens the version in use for the next interview after an old one is sent", async () => {
    await draft("d-old", OLD, "Well");
    await open();
    wrapper.vm.s.resetSurvey();
    await settle();
    await vi.waitFor(() => expect(opened()).toBe(NEW));
    await settle();
    expect(address()).toBe(`/omniquery/${NEW}`);
    expect(wrapper.vm.s.responses.q_source).toBeUndefined();
  });

  it("starts a new interview on the version in use from anywhere in the app", async () => {
    await open(NEW);
    await draft("d-old", OLD, "Well");
    await wrapper.vm.s.selectSurvey(OLD, { startNew: true });
    await settle();
    expect(opened()).toBe(NEW);
    expect(address()).toBe(`/omniquery/${NEW}`);
    await wrapper.vm.s.selectSurvey(OLD, { draftId: "d-old" });
    await settle();
    expect(opened()).toBe(OLD);
  });
});

describe("a survey left before the server answers stays closed", () => {
  let wrapper;
  let answer;

  const holdAnswer = (name) => {
    slowSchema[name] = new Promise((resolve) => (answer = resolve));
  };
  const saveOnDevice = (name) => db.templates.put({ template_name: name, title: schemas[name].title, project: "P-1", schema: schemas[name] });
  // the server's copy is dated when it is saved, and the page has it by then
  const lateAnswer = async () => {
    answer();
    await vi.waitFor(async () => expect((await db.templates.get("OQS-WATER")).modified).toBeTruthy());
    await settle();
  };
  // toasts outlast the test that raised them, so count them rather than look for none
  const notDownloadedToasts = () => [...document.body.querySelectorAll("li")].filter((li) => li.textContent.includes("not yet downloaded on your device")).length;
  const surveyShown = () => document.body.textContent.includes("Water source");

  beforeEach(async () => {
    bootstrap = assigned;
    setLanguages(useTranslation(), "en");
    await db.templates.clear();
    await db.responses.clear();
    window.scrollTo = vi.fn();
    recordHistory();
    openLink("/omniquery/project/P-1", { initial_project_id: "P-1" });
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    await saveOnDevice("OQS-WATER");
    holdAnswer("OQS-WATER");
  });
  afterEach(() => {
    delete slowSchema["OQS-WATER"];
    closeApp(wrapper);
    document.body.innerHTML = "";
    delete window.frappe;
    vi.restoreAllMocks();
  });

  it.each([
    ["All surveys", () => wrapper.vm.s.goHome(), "catalog", "/omniquery/"],
    ["the project page", () => wrapper.vm.s.openProjectPage("P-1"), "Village Water", "/omniquery/project/P-1"],
    ["Back", () => goBack(), "Village Water", "/omniquery/project/P-1"],
  ])("when left by %s", async (way, leave, page, address) => {
    const toasts = notDownloadedToasts();
    await wrapper.vm.s.selectSurvey("OQS-WATER");
    await settle();
    expect(surveyShown(), "the copy on the device shows at once").toBe(true);
    await leave();
    await settle();
    const visited = shown;
    expect(shownView()).toBe(page);

    await lateAnswer();
    expect(shownView(), "after the late answer").toBe(page);
    expect(wrapper.vm.s.activeTemplate).toBeNull();
    expect(wrapper.vm.s.loadingSurveyId).toBe("");
    expect(window.location.pathname).toBe(address);
    expect(shown, "no entry for the survey that was left").toBe(visited);
    expect(notDownloadedToasts()).toBe(toasts);
  });

  it("when its Start is pressed and the list is opened before anything shows", async () => {
    await db.templates.clear();
    call.mockClear();
    let done = false;
    wrapper.vm.s.selectSurvey("OQS-WATER").then(() => (done = true));
    await vi.waitFor(() => expect(call).toHaveBeenCalledWith("omniquery.api.survey.get_schema", { template_name: "OQS-WATER" }));
    wrapper.vm.s.closeProjectPage();
    await settle();

    answer();
    await vi.waitFor(() => expect(done).toBe(true));
    await settle();
    expect(shownView()).toBe("catalog");
    expect((await db.templates.get("OQS-WATER"))?.title, "still saved for offline use").toBe("Water Access Survey");
  });

  // the page changes in the instant between the survey opening and its address being set
  it.each([
    ["opened from the app", () => wrapper.vm.s.selectSurvey("OQS-WATER")],
    ["reached by Back", () => goBack()],
  ])("when left the moment it opens, %s", async (way, openAgain) => {
    await wrapper.vm.s.selectSurvey("OQS-WATER");
    await settle();
    await wrapper.vm.s.openProjectPage("P-1");
    await settle();
    const stop = watch(
      () => wrapper.vm.s.activeTemplate,
      (survey) => survey && queueMicrotask(() => wrapper.vm.s.openProjectPage("P-1")),
      { flush: "sync" },
    );
    await openAgain();
    await settle();
    stop();
    expect(shownView()).toBe("Village Water");
    expect(window.location.pathname).toBe("/omniquery/project/P-1");
  });

  it("and does not replace another survey opened meanwhile", async () => {
    await wrapper.vm.s.selectSurvey("OQS-WATER");
    await wrapper.vm.s.goHome();
    await wrapper.vm.s.selectSurvey("OQS-INTAKE", { startNew: true });
    wrapper.vm.s.responses.q_note = "kept";

    await lateAnswer();
    expect(wrapper.vm.s.activeTemplate.template_name).toBe("OQS-INTAKE");
    expect(wrapper.vm.s.responses.q_note).toBe("kept");
    expect(window.location.pathname).toBe("/omniquery/OQS-INTAKE");
  });

  it("but one the surveyor stays on has its address, scroll and focus before the answer, which moves none of them", async () => {
    await wrapper.vm.s.selectSurvey("OQS-WATER");
    await vi.waitFor(() => expect(document.activeElement.id).toBe("section_heading"));
    await flushPromises();
    expect(window.location.pathname).toBe("/omniquery/OQS-WATER");

    const button = document.body.querySelector("main button");
    button.focus();
    window.scrollTo.mockClear();
    await lateAnswer();
    expect(surveyShown()).toBe(true);
    expect(document.activeElement, "focus stays where the surveyor put it").toBe(button);
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/omniquery/OQS-WATER");
  });
});

describe("the microphone records for the draft being filled (#37)", () => {
  let wrapper;
  let microphone;
  const micButton = () => document.body.querySelector("header button[aria-label*='microphone']");

  beforeEach(async () => {
    bootstrap = assigned;
    setLanguages(useTranslation(), "en");
    await db.templates.clear();
    await db.responses.clear();
    await db.audio_recordings.clear();
    window.scrollTo = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    microphone = fakeMicrophone();
    recordHistory();
    openLink("/omniquery/project/P-1", { initial_project_id: "P-1", user_roles: ["OmniQuery User"] });
    wrapper = mount(App, { attachTo: document.body });
    await settle();
  });
  afterEach(() => {
    closeApp(wrapper);
    useAudioRecorder().discardAudio();
    document.body.innerHTML = "";
    delete window.frappe;
    vi.restoreAllMocks();
  });

  async function openSurvey() {
    await wrapper.vm.s.selectSurvey("OQS-WATER");
    await settle();
  }

  it("offers no microphone on the project page", () => {
    expect(shownView()).toBe("Village Water");
    expect(micButton()).toBeNull();
  });

  it("releases the microphone on Back and keeps what was recorded with the draft that was left", async () => {
    await openSurvey();
    const draftId = wrapper.vm.s.currentDraftId;
    micButton().click();
    await vi.waitFor(() => expect(wrapper.vm.s.isRecording).toBe(true));

    await goBack();
    expect(shownView()).toBe("Village Water");
    expect(wrapper.vm.s.isRecording).toBe(false);
    expect(microphone.track.stop, "the browser's recording indicator goes off").toHaveBeenCalled();
    await vi.waitFor(async () => expect(await db.audio_recordings.get(draftId)).toMatchObject({ response_name: draftId, status: "pending" }));
  });

  it("offers no microphone on a site that turned recording off", async () => {
    window.frappe.omniquery_settings = { allow_recording: 0 };
    await openSurvey();
    expect(micButton()).toBeNull();
  });

  it("saves the recording with its draft at the site's limit, and says how to go on", async () => {
    window.frappe.omniquery_settings = { recording_minutes: 0.001 };
    await openSurvey();
    const draftId = wrapper.vm.s.currentDraftId;
    micButton().click();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Tap the microphone to record the rest."));
    expect(microphone.track.stop).toHaveBeenCalled();
    expect(await db.audio_recordings.get(draftId)).toBeTruthy();
    expect(wrapper.vm.s.currentDraftId, "the interview goes on").toBe(draftId);
  });

  it("follows the open survey's workspace, which can only narrow what the site allows", async () => {
    await openSurvey();
    const { s } = wrapper.vm;
    const survey = s.activeTemplate;
    const offered = async (site, recording) => {
      window.frappe.omniquery_settings = { allow_recording: site };
      s.activeTemplate = { ...survey, recording };
      await settle();
      return Boolean(micButton());
    };
    expect(await offered(1, { allowed: 0, minutes: 0 }), "the workspace turned it off").toBe(false);
    expect(await offered(1, { allowed: 1, minutes: 0 })).toBe(true);
    expect(await offered(1, undefined), "a survey saved before workspaces had settings").toBe(true);
    expect(await offered(0, { allowed: 1, minutes: 0 }), "the site turned it off").toBe(false);
  });

  it.each([
    [0.001, 60],
    [60, 0.001],
    [0, 0.001],
    [0.001, 0],
  ])("stops at the shorter of the site's %s minutes and the workspace's %s", async (site, workspace) => {
    window.frappe.omniquery_settings = { recording_minutes: site };
    await openSurvey();
    const { s } = wrapper.vm;
    s.activeTemplate = { ...s.activeTemplate, recording: { allowed: 1, minutes: workspace } };
    await settle();
    micButton().click();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Recording stopped at 0.001 minutes"));
  });

  it("explains a blocked microphone in an alert the surveyor can dismiss by name", async () => {
    navigator.mediaDevices.getUserMedia.mockRejectedValue(micError("NotAllowedError"));
    await openSurvey();
    const scrolledTo = [];
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () { scrolledTo.push(this); };
    onTestFinished(() => { Element.prototype.scrollIntoView = scrollIntoView; });
    micButton().click();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Microphone access is blocked"));
    expect(document.body.textContent).toContain("Allow microphone access for this site in your browser settings");
    // the microphone is in the sticky header, the message at the top of a page that may be scrolled away
    await vi.waitFor(() => expect(scrolledTo.some((el) => el.textContent.includes("Microphone access is blocked"))).toBe(true));

    const dismiss = Array.from(document.body.querySelectorAll("main button")).find((b) => b.getAttribute("aria-label") === "Dismiss" || b.textContent.trim() === "Dismiss");
    expect(dismiss, "a Dismiss button with a name").toBeTruthy();
    // in the corner, as frappe-ui puts its own; the actions slot gives it a line of its own under the text
    expect(dismiss.closest("[data-slot='actions']"), "not in the row for actions").toBeNull();
    expect(dismiss.className).toMatch(/\babsolute\b/);
    dismiss.click();
    await nextTick();
    expect(document.body.textContent).not.toContain("Microphone access is blocked");
    expect(document.activeElement, "focus goes back to the microphone, not to the page").toBe(micButton());
  });

  it("keeps the recording with the submitted response and takes the microphone away on the success screen", async () => {
    await openSurvey();
    const draftId = wrapper.vm.s.currentDraftId;
    micButton().click();
    await vi.waitFor(() => expect(wrapper.vm.s.isRecording).toBe(true));

    await wrapper.vm.s.submitForm();
    await settle();
    expect(wrapper.vm.s.isSubmitted).toBe(true);
    expect(micButton(), "nothing left to record").toBeNull();
    expect(await db.audio_recordings.get(draftId)).toMatchObject({ response_name: draftId });
    expect(await db.audio_recordings.count(), "saved once, not again by the exit watcher").toBe(1);
  });
});

describe("an opened survey starts at the top, with focus where the work is (#20)", () => {
  let wrapper;
  const heading = () => document.getElementById("section_heading");
  const cardHasFocus = (code) => document.getElementById("qc_" + code)?.contains(document.activeElement);
  // a draft of OQS-INTAKE with these answers, as the device keeps one
  let draftId, drafts = 0;
  const saveDraft = (responses) =>
    db.responses.put({ response_uid: (draftId = `OQS-DRAFT-${++drafts}`), template_name: "OQS-INTAKE", status: "Draft", responses, active_section_index: 0, updated_at: new Date().toISOString() });

  beforeEach(async () => {
    bootstrap = assigned;
    setLanguages(useTranslation(), "en");
    await db.templates.clear();
    await db.responses.clear();
    window.scrollTo = vi.fn();
    recordHistory();
  });
  afterEach(() => {
    closeApp(wrapper);
    document.body.innerHTML = "";
    delete window.frappe;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function openCatalog() {
    openLink("/omniquery");
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    window.scrollTo.mockClear();
  }
  const scrolledToTop = () => expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });

  it("puts a new survey's surveyor on the section heading, at the top of the page", async () => {
    await openCatalog();
    await wrapper.vm.s.selectSurvey("OQS-INTAKE", { startNew: true });
    await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
    expect(heading().getAttribute("tabindex"), "focusable, not a tab stop").toBe("-1");
    scrolledToTop();
  });

  it("resumes a draft on its first required question left, past an optional one skipped", async () => {
    await saveDraft({ q_name: "Sunita Dairy" });
    await openCatalog();
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    await wrapper.vm.s.selectSurvey("OQS-INTAKE", { draftId });
    await vi.waitFor(() => expect(cardHasFocus("q_village"), "focus in the Village card").toBe(true));
    expect(cardHasFocus("q_note"), "not the optional question the surveyor skipped").toBe(false);
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ behavior: "smooth", block: "start" }));
    scrolledToTop();
  });

  it("puts a draft with every required answer given on the heading", async () => {
    await saveDraft({ q_name: "Sunita Dairy", q_village: "Rampur" });
    await openCatalog();
    await wrapper.vm.s.selectSurvey("OQS-INTAKE", { draftId });
    await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
  });

  it("focuses a survey opened by a link once the loading screen has gone", async () => {
    await saveDraft({ q_name: "Sunita Dairy" });
    openLink("/omniquery/OQS-INTAKE", { initial_survey_id: "OQS-INTAKE" });
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    await vi.waitFor(() => expect(cardHasFocus("q_village")).toBe(true));
    scrolledToTop();
  });

  // the heading is focused straight away, so this fails if it is tried while the spinner shows
  it("focuses the heading of a new survey opened by a link", async () => {
    openLink("/omniquery/OQS-INTAKE", { initial_survey_id: "OQS-INTAKE" });
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
    scrolledToTop();
  });

  // the next test would open that draft as its own (#156)
  it("a test's app saves no draft once it is closed", async () => {
    await openCatalog();
    await wrapper.vm.s.selectSurvey("OQS-INTAKE", { startNew: true });
    wrapper.vm.s.setResponse("q_name", "Sunita Dairy");
    await flushPromises();
    closeApp(wrapper);
    wrapper = null;
    await new Promise((resolve) => setTimeout(resolve, 400)); // past the 300 ms a save waits
    expect(await db.responses.count()).toBe(0);
  });

  it("resets scroll and focus when Back returns to a survey", async () => {
    await openCatalog();
    await wrapper.vm.s.selectSurvey("OQS-WATER");
    await settle();
    await wrapper.vm.s.goHome();
    await settle();
    document.body.querySelector("input[placeholder='Search surveys...']").focus();
    window.scrollTo.mockClear();
    window.frappe.initial_survey_id = "";

    await goBack();
    await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
    scrolledToTop();
  });

  it("leaves focus in the focus-mode dialog of a one-by-one survey", async () => {
    await openCatalog();
    await wrapper.vm.s.selectSurvey("OQS-ONE-BY-ONE", { startNew: true });
    await vi.waitFor(() => expect(document.activeElement.closest("[role=dialog]"), "focus in the dialog").toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 150)); // past any late focus move
    expect(document.activeElement.closest("[role=dialog]"), "not pulled back to the page beneath").toBeTruthy();
    expect(document.activeElement).not.toBe(heading());
  });

  it("jumps instead of gliding when the surveyor asks for reduced motion", async () => {
    fakeScreen({ "prefers-reduced-motion": "reduce" });
    await saveDraft({ q_name: "Sunita Dairy" });
    await openCatalog();
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    await wrapper.vm.s.selectSurvey("OQS-INTAKE", { draftId });
    await vi.waitFor(() => expect(cardHasFocus("q_village")).toBe(true));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "start" });
  });
});

describe("moving between a survey's sections", () => {
  let wrapper;
  const heading = () => document.getElementById("section_heading")?.textContent.trim();
  const press = (label) => {
    const button = Array.from(document.body.querySelectorAll("main button")).find((b) => b.textContent.trim() === label);
    button.focus();
    button.click();
  };
  const move = async (label) => {
    press(label);
    await settle();
  };
  const focusIsIn = (code) => expect(document.getElementById("qc_" + code)?.contains(document.activeElement), `focus on ${code}, not ${document.activeElement.outerHTML.slice(0, 80)}`).toBe(true);
  const s = () => wrapper.vm.s;

  beforeEach(async () => {
    bootstrap = assigned;
    setLanguages(useTranslation(), "en");
    await db.templates.clear();
    await db.responses.clear();
    window.scrollTo = vi.fn();
    recordHistory();
    openLink("/omniquery/project/P-1", { initial_project_id: "P-1" });
    wrapper = mount(App, { attachTo: document.body });
    await settle();
    await s().selectSurvey("OQS-SECTIONS", { startNew: true });
    await settle();
    s().setResponse("q_person", "Asha");
  });
  afterEach(() => {
    closeApp(wrapper);
    document.body.innerHTML = "";
    delete window.frappe;
    vi.restoreAllMocks();
  });

  it("Next and Previous put focus on the section's first question, at the top of the page", async () => {
    await move("Next");
    expect(heading()).toBe("Work");
    focusIsIn("q_job");
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: "instant" });
    await move("Next");
    focusIsIn("q_income");
    await move("Previous");
    expect(heading()).toBe("Work");
    focusIsIn("q_job");
  });

  it("Back goes to the section before with its answers kept, and leaves only from the first", async () => {
    await move("Next");
    s().setResponse("q_job", "Tailor");
    await move("Next");
    expect(heading()).toBe("Money");

    await goBack();
    expect(heading()).toBe("Work");
    focusIsIn("q_job");
    expect(s().responses).toMatchObject({ q_person: "Asha", q_job: "Tailor" });
    await goBack();
    expect(heading()).toBe("People");
    focusIsIn("q_person");
    await goForward();
    expect(heading(), "Forward").toBe("Work");
    await goBack();
    await goBack();
    expect(shownView()).toBe("Village Water");
  });

  it("Previous uses up the entry Next made, so Back never goes to a later section", async () => {
    await move("Next");
    await move("Next");
    await move("Previous");
    await goBack();
    expect(heading()).toBe("People");
    await goBack();
    expect(shownView()).toBe("Village Water");
  });

  it("Forward does not pass a required question emptied since", async () => {
    await move("Next");
    await goBack();
    s().setResponse("q_person", "");
    await goForward();
    await vi.waitFor(() => focusIsIn("q_person"));
    expect(heading()).toBe("People");
    expect(s().validationErrors.q_person).toBeTruthy();
  });

  it("a Next that is refused adds no entry", async () => {
    s().setResponse("q_person", "");
    const before = shown;
    await move("Next");
    expect(heading()).toBe("People");
    expect(shown).toBe(before);
  });

  it("Back from the page after the survey returns to the section it was left in", async () => {
    await move("Next");
    await s().goHome();
    await settle();
    await goBack();
    await vi.waitFor(() => expect(heading()).toBe("Work"));
    expect(s().responses.q_person).toBe("Asha");
    await goBack();
    expect(heading()).toBe("People");
  });

  it("Back returns to the interview that was left, not a newer draft of the same survey", async () => {
    await move("Next");
    await s().goHome();
    await settle();
    const [left] = await db.responses.where("template_name").equals("OQS-SECTIONS").toArray();
    await db.responses.put({ ...left, response_uid: "newer-draft", responses: { q_person: "Bina" }, updated_at: "2099-01-01T00:00:00Z" });
    await goBack();
    await vi.waitFor(() => expect(heading()).toBe("Work"));
    expect(s().responses.q_person).toBe("Asha");
  });

  it("a page reloaded partway keeps its section, and Back still works", async () => {
    await move("Next");
    await s().goHome(); // saves the draft
    await settle();
    await goBack();
    closeApp(wrapper);
    window.frappe = { user: "surveyor@ommnomi.test", initial_survey_id: "OQS-SECTIONS" };
    wrapper = mount(App, { attachTo: document.body });
    await vi.waitFor(() => expect(heading()).toBe("Work"));
    await goBack();
    await vi.waitFor(() => expect(heading()).toBe("People"));
  });

  it("Back from the success screen leaves the survey, and the next one opens on its questions", async () => {
    await move("Next");
    await move("Next");
    await s().submitForm();
    await settle();
    expect(s().isSubmitted).toBe(true);
    await goBack();
    expect(shownView()).toBe("Village Water");
    await s().selectSurvey("OQS-SECTIONS", { startNew: true });
    await settle();
    expect(heading()).toBe("People");
  });

  it("in focus mode Back shows the section before, still one question at a time", async () => {
    s().isFocusMode = true;
    s().onFocusModeFinishSection();
    await settle();
    expect(s().activeSectionIndex).toBe(1);
    await goBack();
    expect(s().activeSectionIndex).toBe(0);
    expect(s().isFocusMode).toBe(true);
    expect(document.activeElement.closest("[role=dialog]"), "focus stays in the dialog").toBeTruthy();
  });
});

describe("a survey with no questions says so", () => {
  let wrapper;
  // every way a template can reach the app with nothing to ask
  const withNothingToAsk = {
    "no sections": { sections: [], questions: [] },
    "sections but no questions": { sections: [{ section_code: "s1", section_title: "Enterprise" }, { section_code: "s2", section_title: "Income" }], questions: [] },
    "no questions list at all": { sections: [{ section_code: "s1", section_title: "Enterprise" }] },
    "questions only in a section it does not have": { sections: [{ section_code: "s1", section_title: "Enterprise" }], questions: [{ question_code: "q_lost", section_code: "gone", field_type: "Data", label_en: "Lost" }] },
  };
  const heading = () => document.getElementById("section_heading");
  const button = (label) => Array.from(document.body.querySelectorAll("button")).find((b) => (b.getAttribute("aria-label") || b.textContent).trim() === label);

  beforeEach(async () => {
    bootstrap = assigned;
    setLanguages(useTranslation(), "en");
    await db.templates.clear();
    await db.responses.clear();
    window.scrollTo = vi.fn();
    recordHistory();
  });
  afterEach(() => {
    closeApp(wrapper);
    document.body.innerHTML = "";
    delete schemas["OQS-EMPTY"];
    delete window.frappe;
  });

  async function open(schema, { guest = false } = {}) {
    schemas["OQS-EMPTY"] = { template_name: "OQS-EMPTY", title: "Enterprise Census", project: "P-1", ...schema };
    openLink("/omniquery/OQS-EMPTY", { initial_survey_id: "OQS-EMPTY" });
    if (guest) window.frappe.user = "Guest";
    wrapper = mount(App, { attachTo: document.body });
    await settle();
  }

  it.each(Object.entries(withNothingToAsk))("shows the message for %s", async (_, schema) => {
    await open(schema);
    expect(heading()?.textContent.trim()).toBe("This survey has no questions yet");
    expect(document.body.textContent, "names the survey").toContain("Enterprise Census");
    expect(document.body.textContent).not.toContain("Completed");
    for (const label of ["Next", "Submit Survey"]) expect(button(label), label).toBeUndefined();
    expect(button("Unmute / record microphone"), "nothing to record").toBeUndefined();
    expect(document.querySelector('[title="Overall Form Progress"]'), "no progress to show").toBeNull();
    await vi.waitFor(() => expect(document.activeElement, "focus on the message").toBe(heading()));
  });

  // the page of an account set to English brings the app's Hindi beside it
  it.each([true, false])("is all in Hindi on a site set to English (guest: %s)", async (guest) => {
    setLanguages(useTranslation(), "hi");
    await open(withNothingToAsk["no sections"], { guest });
    const main = document.querySelector("main").textContent.replace("Enterprise Census", "");
    expect(main).toContain("इस सर्वेक्षण");
    expect(main).not.toMatch(/[A-Za-z]/);
  });

  it("goes back to the surveys without asking about saved responses", async () => {
    await open(withNothingToAsk["sections but no questions"]);
    button("All surveys").click();
    await vi.waitFor(() => expect(surveyTitles()).toContain("Water Access Survey"));
    expect(await db.responses.count(), "no empty draft").toBe(0);
  });

  it("leaves by the header's home button with no exit dialog", async () => {
    await open(withNothingToAsk["no sections"]);
    button("Return to Home").click();
    await vi.waitFor(() => expect(surveyTitles()).toContain("Water Access Survey"));
    expect(document.body.textContent).not.toContain("Exit Survey?");
  });

  it("offers a guest no surveys list, which needs a login", async () => {
    await open(withNothingToAsk["no sections"], { guest: true });
    expect(heading()?.textContent.trim()).toBe("This survey has no questions yet");
    expect(button("All surveys")).toBeUndefined();
  });

  it("still opens a survey that has one section without questions", async () => {
    await open({
      sections: [{ section_code: "s1", section_title: "Introduction" }, { section_code: "s2", section_title: "Income" }],
      questions: [{ question_code: "q_income", section_code: "s2", field_type: "Data", label_en: "Income" }],
    });
    expect(heading().textContent.trim()).toBe("Introduction");
    expect(button("Next")).toBeTruthy();
  });
});

describe("a range question answered 0 counts as answered (#21)", () => {
  let wrapper;
  const card = () => document.getElementById("qc_q_years");
  const choice = (n) => Array.from(card().querySelectorAll("[role=radio]")).find((r) => r.textContent.trim() === String(n));
  const checked = () => Array.from(card().querySelectorAll("[role=radio][aria-checked=true]")).map((r) => r.textContent.trim());
  const saveDraft = (responses) =>
    db.responses.put({ response_uid: "OQS-DRAFT-YEARS", template_name: "OQS-YEARS", status: "Draft", responses, active_section_index: 0, updated_at: new Date().toISOString() });

  beforeEach(async () => {
    bootstrap = assigned;
    setLanguages(useTranslation(), "en");
    await db.templates.clear();
    await db.responses.clear();
    window.scrollTo = vi.fn();
    recordHistory();
    openLink("/omniquery");
    wrapper = mount(App, { attachTo: document.body });
    await settle();
  });
  afterEach(() => {
    closeApp(wrapper);
    document.body.innerHTML = "";
    delete window.frappe;
    vi.restoreAllMocks();
  });

  it("shows a new survey's range question as not answered, then keeps the 0 the surveyor picks", async () => {
    await wrapper.vm.s.selectSurvey("OQS-YEARS", { startNew: true });
    await vi.waitFor(() => expect(card()).toBeTruthy());
    expect(card().textContent).toContain("Not answered");
    expect(checked(), "no answer picked for the surveyor").toEqual([]);
    expect(wrapper.vm.s.progressPercent).toBe(0);

    choice(0).click();
    await nextTick();
    expect(wrapper.vm.s.responses.q_years).toBe(0);
    expect(checked()).toEqual(["0"]);
    expect(card().textContent).not.toContain("Not answered");
    expect(card().textContent, "the unit from its validation rules").toMatch(/Selected Value\s*0\s*Years/);
    expect(wrapper.vm.s.progressPercent, "the 0 counts towards progress").toBe(50);
  });

  it("reaches 100% without the questions the answers leave out", async () => {
    await wrapper.vm.s.selectSurvey("OQS-YEARS", { startNew: true });
    const asked = wrapper.vm.s.activeTemplate.questions;
    asked.push({ question_code: "q_why", section_code: asked[0].section_code, field_type: "Data", conditional_logic: { depends_on: "q_village", equals: "Sonpur" } });
    wrapper.vm.s.setResponse("q_years", 0);
    wrapper.vm.s.setResponse("q_village", "Rampur");
    expect(wrapper.vm.s.progressPercent).toBe(100);
    wrapper.vm.s.setResponse("q_village", "Sonpur");
    expect(wrapper.vm.s.progressPercent, "now it is asked").toBe(67);
  });

  it("resumes a draft answered 0 past the range question, with the 0 still picked", async () => {
    await saveDraft({ q_years: 0 });
    await wrapper.vm.s.selectSurvey("OQS-YEARS", { draftId: "OQS-DRAFT-YEARS" });
    await vi.waitFor(() => expect(document.getElementById("qc_q_village")?.contains(document.activeElement), "focus on Village").toBe(true));
    expect(checked()).toEqual(["0"]);
    expect(wrapper.vm.s.isSectionComplete(wrapper.vm.s.activeSection), "Village is still to answer").toBe(false);
    wrapper.vm.s.setResponse("q_village", "Rampur");
    expect(wrapper.vm.s.isSectionComplete(wrapper.vm.s.activeSection), "the 0 completes its section").toBe(true);
    wrapper.vm.s.setResponse("q_village", "");

    wrapper.vm.s.openFocusMode();
    expect(wrapper.vm.s.focusQuestionIndex, "focus mode opens on Village, not the 0").toBe(1);
  });
});
