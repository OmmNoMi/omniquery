import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey, startSurvey } from "../support/omniquery.js";

// The home page and Filled Forms by keyboard: one project at a time with its own surveys, and the
// filters as one Tab stop.
const PROJECTS = ["UI Test Simple Project A", "UI Test Simple Project B"];
const SURVEYS = ["UI Test Simple Survey A", "UI Test Simple Survey B"];

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    for (const i of [0, 1]) {
      await createSurvey(
        api,
        { project_name: PROJECTS[i], grantor_organization: "UI Test Grantor" },
        {
          title: SURVEYS[i],
          sections: [{ section_code: "SEC_1", section_title: "Household" }],
          questions: [{ section_code: "SEC_1", question_code: "village", label_en: "Village", field_type: "Text" }],
        }
      );
    }
  });
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    for (const i of [0, 1]) await removeSurvey(api, PROJECTS[i], SURVEYS[i]);
  });
});

test("the project menu lists that project's surveys only, and gives focus back", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));
  await page.goto("/omniquery");
  const title = page.getByRole("heading", { level: 1 });
  const change = page.getByRole("button", { name: "Change project" });
  for (const i of [0, 1]) {
    await change.focus();
    await page.keyboard.press("Enter");
    const item = page.getByRole("menuitem", { name: PROJECTS[i] });
    await expect(item).toBeVisible();
    for (let n = 0; n < 40 && !(await item.evaluate((el) => el === document.activeElement)); n++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(title).toHaveText(PROJECTS[i]);
    await expect(change).toBeFocused();
    await expect(page.getByRole("heading", { name: SURVEYS[i] })).toBeVisible();
    await expect(page.getByRole("heading", { name: SURVEYS[1 - i] })).toHaveCount(0);
  }
  await page.reload();
  await expect(title).toHaveText(PROJECTS[1]);
});

test("Filled Forms opens on the tile's filter, changes it with the arrow keys and closes with Escape", async ({ page }) => {
  await startSurvey(page, PROJECTS[0]);
  await page.locator("#qc_village input").fill("Rampur");
  await page.waitForTimeout(1200); // the draft saves a moment after typing
  await page.goto("/omniquery");
  const tile = page.locator("[data-tile='drafts']");
  await expect(tile).toHaveAccessibleName(/^Drafts: [1-9]/);
  await tile.focus();
  await page.keyboard.press("Enter");

  const chosen = page.getByRole("radio", { checked: true });
  await expect(chosen).toHaveText(/^Drafts/);
  const discard = page.getByRole("button", { name: /^Discard/ }).first();
  await discard.focus();
  await page.keyboard.press("Enter");
  // by role: a screen reader has to reach the question too
  const confirm = page.getByRole("dialog", { name: "Discard saved draft?" });
  await expect(confirm.getByRole("button", { name: "Discard draft" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(discard).toBeFocused();
  await chosen.focus();
  await page.keyboard.press("ArrowRight");
  await expect(chosen).not.toHaveText(/^Drafts/);
  await expect(chosen).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("[role='radio']:focus"), "Tab leaves the filters").toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tile).toBeFocused();
});

test("offline is said in the header", async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));
  await page.goto("/omniquery");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const status = page.locator("header [role='status']");
  await expect(status).toHaveText("");
  await context.setOffline(true);
  await expect(status).toHaveText("Offline");
  await context.setOffline(false);
  await expect(status).toHaveText("");
});
