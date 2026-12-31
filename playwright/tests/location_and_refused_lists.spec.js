// Where an interview happened, or that the surveyor refused to share it, outlives a reload and reaches the
// server (#133). And a server that refuses or breaks is not shown as a missing connection (PR #109).
import { randomUUID } from "node:crypto";
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Place Project";
const TITLES = { open: "UI Test Place Survey", closed: "UI Test Closed Survey" };
const CLOSED_PROJECT = "UI Test Closed Project";
const SURVEYOR = "ui-place-surveyor@example.com";
const password = randomUUID();
const names = {};

const removeSurveyor = async (api) => {
  const { data: surveyors } = await api.get_list("OmniQuery Surveyor", ["name"], [["user", "=", SURVEYOR]]);
  for (const s of surveyors) await api.remove_doc("OmniQuery Surveyor", s.name);
  await api.remove_doc("User", SURVEYOR, true);
};
const survey = (title, open) => ({
  title,
  is_public_citizen_link: open,
  sections: [{ section_code: "SEC_1", section_title: "Visit" }],
  questions: [
    { section_code: "SEC_1", question_code: "remarks", label_en: "Remarks", field_type: "Text", is_mandatory: 0 },
    { section_code: "SEC_1", question_code: "place", label_en: "Place", field_type: "GPS Location", is_mandatory: 0 },
  ],
});

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    await createSurvey(api, { project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" }, survey(TITLES.open, 1));
    await createSurvey(api, { project_name: CLOSED_PROJECT, grantor_organization: "UI Test Grantor" }, survey(TITLES.closed, 0));
    for (const [key, title] of Object.entries(TITLES)) names[key] = (await api.get_list("OmniQuery Template", ["name"], [["title", "=", title]])).data[0].name;
    names.project = (await api.get_doc("OmniQuery Template", names.open)).data.project;
    await removeSurveyor(api);
    await api.insert_doc("User", { email: SURVEYOR, first_name: "Place", send_welcome_email: 0, new_password: password, roles: [{ role: "OmniQuery User" }] });
  });
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    await removeSurvey(api, PROJECT_NAME, TITLES.open);
    await removeSurvey(api, CLOSED_PROJECT, TITLES.closed);
    await removeSurveyor(api);
  });
});

async function openAs(browser, baseURL, options = {}, signedIn = true) {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, viewport: { width: 375, height: 812 }, ...options });
  if (signedIn) expect((await context.request.post("/api/method/login", { form: { usr: SURVEYOR, pwd: password } })).ok()).toBe(true);
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));
  return { context, page };
}
// for a picture to look at: SHOT is where it goes, and the wait lets a message finish fading in
const shot = async (page, name) => {
  if (!process.env.SHOT) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.SHOT}-${name}.png` });
};
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const [name, options, expected] of [
  ["a location", { geolocation: { latitude: 26.9124, longitude: 75.7873, accuracy: 8 }, permissions: ["geolocation"] }, { gps_status: "Captured", gps_latitude: 26.9124 }],
  ["a refused location", { permissions: [] }, { gps_status: "Denied", gps_latitude: 0 }],
]) {
  test(`${name} survives a reload and reaches the server`, async ({ browser, playwright, baseURL, storageState }) => {
    const { context, page } = await openAs(browser, baseURL, options);
    try {
      // the save that carries the location, not the one before it
      const saved = (text) =>
        page.waitForResponse((r) => /sync\.sync_draft/.test(r.url()) && r.ok() && r.request().postData().includes(text));
      await page.goto(`/omniquery/${names.open}`);
      await page.getByRole("textbox", { name: /Remarks/ }).fill(name);
      const first = saved(expected.gps_status);
      await page.getByRole("button", { name: "Capture GPS" }).click();
      await first;

      await page.reload();
      await expect(page.getByRole("textbox", { name: /Remarks/ })).toHaveValue(name);
      const again = saved(`${name}, later`);
      await page.getByRole("textbox", { name: /Remarks/ }).fill(`${name}, later`);
      const sent = JSON.parse((await again).request().postData());
      const draft = typeof sent.draft === "string" ? JSON.parse(sent.draft) : sent.draft;
      expect(draft.gps_status).toBe(expected.gps_status);

      await withApi({ playwright, baseURL, storageState }, async (api) => {
        const { data } = await api.get_list("OmniQuery Response", ["gps_status", "gps_latitude"], [["idempotency_key", "=", draft.idempotency_key]]);
        expect(data).toEqual([expected]);
      });
    } finally {
      await context.close();
    }
  });
}

test("a list the server refuses or cannot give is not called a missing connection", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL);
  try {
    const lists = /omniquery\.api\.survey\.(get_bootstrap_data|list_active_templates)/;
    const card = page.locator("main").getByText(TITLES.open).first();
    const alert = page.locator("main").getByRole("alert");
    await page.goto("/omniquery");
    await page.evaluate((project) => localStorage.setItem("omniquery_selected_project", project), names.project);
    await page.reload();
    await expect(card).toBeVisible();

    let status = 500;
    await page.route(lists, (route) => (status ? route.fulfill({ status, json: { exc_type: status === 403 ? "PermissionError" : "ServerError" } }) : route.continue()));
    await page.reload();
    await expect(alert).toContainText("The server could not send your surveys");
    await expect(card).toBeVisible();
    await shot(page, "server");

    status = 403;
    await page.reload();
    await expect(alert).toContainText("You do not have access to OmniQuery surveys");
    await expect(card).toHaveCount(0);
    await expect(page.getByText("Check your network connection")).toHaveCount(0);
    expect(await fits(page)).toBe(true);
    await shot(page, "refused");

    status = 0;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(card).toBeVisible();
    await expect(alert).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("a link to a survey the surveyor may not open says so", async ({ browser, baseURL }) => {
  const { context, page } = await openAs(browser, baseURL);
  try {
    await page.goto(`/omniquery/${names.closed}`);
    await expect(page.getByText("You do not have access to this survey. Ask your supervisor.")).toBeVisible();
    await shot(page, "link");
  } finally {
    await context.close();
  }
  const guest = await openAs(browser, baseURL, {}, false);
  try {
    await guest.page.goto(`/omniquery/${names.closed}`);
    await expect(guest.page.getByText("This survey is not open to everyone. Sign in to open it.")).toBeVisible();
    await shot(guest.page, "guest");
  } finally {
    await guest.context.close();
  }
});
