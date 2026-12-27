// A published survey with nothing to ask says so, instead of a blank section marked "Completed"
// or the surveys list with no word. It takes focus on its message and is left with one key press.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey, startSurvey } from "../support/omniquery.js";

const SURVEYS = [
  { project: "UI Test No Questions Project", title: "UI Test No Questions Survey", sections: [{ section_code: "SEC_1", section_title: "Basic section" }] },
  { project: "UI Test No Sections Project", title: "UI Test No Sections Survey", sections: [] },
];

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    for (const { project, title, sections } of SURVEYS) {
      await createSurvey(api, { project_name: project, grantor_organization: "UI Test Grantor" }, { title, sections, questions: [], is_public: 1 });
    }
  });
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    for (const { project, title } of SURVEYS) await removeSurvey(api, project, title);
  });
});

for (const [width, height] of [[1280, 900], [375, 812]]) {
  for (const { project, title } of SURVEYS) {
    test(`${title} at ${width}px: the message, by keyboard, and back to the surveys`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await startSurvey(page, project);
      const heading = page.getByRole("heading", { name: "This survey has no questions yet" });
      await expect(heading).toBeFocused();
      await expect(page.locator("main")).toContainText(title);
      await expect(page.getByRole("button", { name: "Next" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /microphone/ })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "All surveys" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(heading).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Project details/ }).first()).toBeVisible();
      await expect(page.getByText("Exit Survey?")).toHaveCount(0);
    });
  }
}

test("a guest with the link gets the message and no button to the surveys, which need a login", async ({ browser, playwright, baseURL, storageState }) => {
  const { title } = SURVEYS[0];
  const name = await withApi({ playwright, baseURL, storageState }, async (api) => {
    const { data } = await api.get_list("OmniQuery Template", ["name"], [["title", "=", title]]);
    return data[0].name;
  });
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, viewport: { width: 375, height: 812 } });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));
    await page.goto(`/omniquery/${name}`);
    await expect(page.getByRole("heading", { name: "This survey has no questions yet" })).toBeFocused();
    await expect(page.locator("main")).toContainText("Ask the person who sent you this link");
    await expect(page.getByRole("button", { name: "All surveys" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
