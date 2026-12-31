import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";

// A server that refuses or fails is not the same as no connection: the surveyor is told which, and
// the surveys on the device stay only while they may still be used (PR #109). The server is faked at
// frappe-ui's call().
let server;
vi.mock("frappe-ui", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, call: vi.fn(async (method, args) => server(method, args)), toast: { ...actual.toast, warning: vi.fn(), error: vi.fn(), success: vi.fn() } };
});

import { toast } from "frappe-ui";
import App from "../../App.vue";
import { db } from "../../services/db";
import { useTranslation } from "../../composables/useTranslation";
import { closeApp } from "../../test/closeApp";
import { setLanguages } from "../../../test/support/languages";

const NAME = "TMPL-SAVED";
const saved = { template_name: NAME, title: "Saved Survey", project: "P1", version: 1, schema: { name: NAME, title: "Saved Survey", sections: [], questions: [] } };
const httpError = (status, exc_type) => Object.assign(new Error(`HTTP ${status}`), { status, exc_type });
const REFUSED = httpError(403, "PermissionError");
const BROKEN = httpError(500);
const OFFLINE = new TypeError("Failed to fetch");
const setCookie = (value) => (document.cookie = `user_id=${value}`);
const SURVEYOR = window.frappe.user;

let wrapper;
const alerts = () => [...document.querySelectorAll("[role='alert']")].map((a) => a.textContent).join(" | ");
const page = () => document.body.textContent;

async function open(error) {
  server = typeof error === "function" ? error : async () => {
    throw error;
  };
  wrapper = mount(App, { attachTo: document.body });
  await flushPromises();
  await vi.waitFor(() => {
    if (page().includes("Loading surveys")) throw new Error("still loading");
  });
  await flushPromises();
  return wrapper.vm.s;
}

beforeEach(async () => {
  setLanguages(useTranslation(), "en");
  await Promise.all([db.wal.clear(), db.responses.clear(), db.templates.clear()]);
  await db.templates.put(saved);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  window.history.replaceState({}, "", "/omniquery");
  window.scrollTo = vi.fn();
  for (const fn of [toast.warning, toast.error]) fn.mockClear();
});
afterEach(() => {
  closeApp(wrapper);
  document.body.innerHTML = "";
  setCookie(SURVEYOR);
  vi.restoreAllMocks();
});

describe("the list of surveys", () => {
  it("offline: the saved surveys, and no alarm", async () => {
    await open(OFFLINE);
    expect(page()).toContain("Saved Survey");
    expect(alerts()).toBe("");
  });

  it("refused: says so, and offers no survey the server would not take", async () => {
    await open(REFUSED);
    expect(alerts()).toContain("You do not have access to OmniQuery surveys");
    expect(page()).not.toContain("Saved Survey");
    expect(page()).not.toContain("Check your network connection");
    expect(await db.templates.get(NAME), "a draft may still need it").toBeTruthy();
  });

  it("server broken: says so, and keeps the saved surveys", async () => {
    await open(BROKEN);
    expect(alerts()).toContain("The server could not send your surveys");
    expect(page()).toContain("Saved Survey");
  });

  it("session ended: asks for a sign-in, and keeps the saved surveys", async () => {
    // what Frappe does on the request that finds the session gone: a Guest's answer, and the cookie
    await open(async (method) => {
      setCookie("Guest");
      return method.endsWith("get_bootstrap_data") ? { user: "Guest", templates: [{ name: "TMPL-PUBLIC", title: "Public Survey", schema: {} }] } : [];
    });
    expect(alerts()).toContain("Session expired");
    expect(alerts()).toContain("Sign in again to get your surveys");
    expect(page()).toContain("Saved Survey");
    expect(page()).not.toContain("Public Survey");
  });

  it("the message goes once the server answers", async () => {
    const s = await open(BROKEN);
    server = async () => ({ templates: [{ name: NAME, title: "Saved Survey", version: 1, schema: { questions: [] } }] });
    await s.goHome();
    await flushPromises();
    expect(alerts()).toBe("");
  });
});

describe("a survey this device does not have", () => {
  it.each([
    ["offline", OFFLINE, "connect to the internet"],
    ["refused", REFUSED, "You do not have access to this survey"],
    ["server broken", BROKEN, "The server could not send this survey"],
  ])("%s: gives the real reason on Start and on Download", async (_, error, text) => {
    const s = await open(OFFLINE);
    server = async () => {
      throw error;
    };
    await s.selectSurvey("TMPL-MISSING");
    await s.handleDownloadSurvey("TMPL-MISSING");
    const said = toast.warning.mock.calls.map(([m]) => m);
    expect(said).toHaveLength(2);
    for (const message of said) expect(message).toContain(text);
  });

  it("a link to it gives the reason too", async () => {
    window.history.replaceState({}, "", "/omniquery/survey/TMPL-MISSING");
    await open(REFUSED);
    expect(toast.warning.mock.calls.flat().join()).toContain("You do not have access to this survey");
  });

  it("does not send a guest to a supervisor they do not have", async () => {
    window.frappe.user = "Guest";
    window.history.replaceState({}, "", "/omniquery/survey/TMPL-MISSING");
    await open(REFUSED);
    expect(toast.warning.mock.calls.flat().join()).toBe("This survey is not open to everyone. Sign in to open it.");
  });
});
