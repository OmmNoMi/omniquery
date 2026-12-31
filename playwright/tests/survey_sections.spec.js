// Moving between a survey's sections in a real browser: Next, Previous, and the browser's own Back
// and Forward each land on the section's first question, and Back leaves only from the first section.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey, startSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Sections Project";
const TEMPLATE_TITLE = "UI Test Sections Survey";
const text = (section_code, question_code) => ({ section_code, question_code, label_en: question_code, field_type: "Text", is_mandatory: 0 });

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) =>
    createSurvey(
      api,
      { project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" },
      {
        title: TEMPLATE_TITLE,
        supported_languages: [{ language: "en" }, { language: "hi" }],
        sections: [
          { section_code: "SEC_1", section_title: "People" },
          { section_code: "SEC_2", section_title: "Work" },
          { section_code: "SEC_3", section_title: "Money" },
        ],
        questions: [
          // enough of them to scroll, so a section that opens has to come back to the top
          ...Array.from({ length: 8 }, (_, i) => text("SEC_1", `a${i + 1}`)),
          { section_code: "SEC_2", question_code: "b1", label_en: "Owns land?", is_mandatory: 0, field_type: "Single Choice (Radio)", options_json: JSON.stringify(["Yes", "No"]) },
          ...Array.from({ length: 8 }, (_, i) => text("SEC_2", `b${i + 2}`)),
          text("SEC_3", "c1"),
        ],
      },
    ),
  );
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

test("a section with no mandatory question says Completed only once it is answered", async ({ page }) => {
  await startSurvey(page, PROJECT_NAME);
  const badge = page.getByText("Completed", { exact: true });
  const next = page.getByRole("button", { name: "Next", exact: true });
  await expect(page.locator("#section_heading")).toHaveText("People");
  await expect(badge).toHaveCount(0);
  await next.click();
  await expect(page.locator("#section_heading")).toHaveText("Work");
  await next.click();
  await expect(page.locator("#section_heading")).toHaveText("Money");
  await expect(badge).toHaveCount(0);
  await page.locator("#qc_c1 input").fill("200");
  await expect(badge).toBeVisible();
  await page.locator("#qc_c1 input").fill("");
  await expect(badge).toHaveCount(0);
});

for (const [width, height] of [[375, 740], [1280, 800]]) {
  test(`Enter on Next, then Back and Forward, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await startSurvey(page, PROJECT_NAME);
    const heading = page.locator("#section_heading");
    const next = page.getByRole("button", { name: "Next", exact: true });
    // on the section, at the top, with its first question focused and in view, and still so later
    const landedOn = async (title, control) => {
      await expect(heading).toHaveText(title);
      await expect(control).toBeFocused();
      await page.waitForTimeout(500);
      await expect(control).toBeFocused();
      await expect(control).toBeInViewport();
      await expect(heading, "the section's name shows").toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => window.scrollY), `${title} opens at the top`).toBe(0);
    };
    const a1 = page.locator("#qc_a1 input");
    const b1 = page.locator("#qc_b1").getByRole("radio").first();
    const c1 = page.locator("#qc_c1 input");
    await expect(page).toHaveTitle(`${TEMPLATE_TITLE} · OmniQuery`);
    const address = page.url();

    await a1.fill("Asha");
    await page.locator("#qc_a8 input").fill("last");
    await next.focus();
    await page.keyboard.press("Enter");
    await landedOn("Work", b1);
    await expect(next, "Next fits on the screen beside Previous").toBeInViewport({ ratio: 1 });
    await page.locator("#qc_b9 input").fill("weaver");
    await next.focus();
    await page.keyboard.press("Enter");
    await landedOn("Money", c1);
    expect(page.url(), "every section has the survey's address").toBe(address);

    await page.goBack();
    await landedOn("Work", b1);
    await expect(page.locator("#qc_b9 input")).toHaveValue("weaver");
    await page.goBack();
    await landedOn("People", a1);
    await expect(a1).toHaveValue("Asha");
    await page.goForward();
    await landedOn("Work", b1);

    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await landedOn("People", a1);
    await page.goBack();
    await expect(page.getByRole("heading", { name: PROJECT_NAME })).toBeVisible();
    await expect(page).toHaveTitle(`${PROJECT_NAME} · OmniQuery`);
    expect(new URL(page.url()).pathname).toContain("/omniquery/project/");
    await page.goForward();
    await landedOn("People", heading); // opened again, so it starts at the section's name
    expect(page.url()).toBe(address);
  });
}

test("a page reloaded partway stays on its section, and Back goes to the one before", async ({ page }) => {
  await startSurvey(page, PROJECT_NAME);
  await page.locator("#qc_a1 input").fill("Asha");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.locator("#section_heading")).toHaveText("Work");
  await page.waitForTimeout(800); // the draft is saved after a pause
  await page.reload();
  await expect(page.locator("#section_heading")).toHaveText("Work");
  await page.goBack();
  await expect(page.locator("#section_heading")).toHaveText("People");
  await expect(page.locator("#qc_a1 input")).toHaveValue("Asha");
});

test("Back from the success screen leaves the survey", async ({ page }) => {
  await startSurvey(page, PROJECT_NAME);
  await page.locator("#qc_a1 input").fill("Asha");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.context().setOffline(true); // the interview stays in this browser's queue, off the site
  await page.getByRole("button", { name: "Submit Survey" }).click();
  await expect(page.locator("#section_heading")).toBeHidden();
  await page.waitForTimeout(500);
  await page.goBack();
  await expect(page.getByRole("heading", { name: PROJECT_NAME })).toBeVisible();
});

test("the app and the survey are each in the language chosen for them", async ({ page }) => {
  await startSurvey(page, PROJECT_NAME);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const land = page.locator("#qc_b1");
  const settings = page.getByRole("dialog");
  await expect(land.getByText("Yes", { exact: true })).toBeVisible();

  // the survey in Hindi, the app still in English
  await page.getByRole("button", { name: "Settings & Configuration" }).click();
  await settings.getByRole("radiogroup", { name: "Survey language" }).getByRole("radio", { name: "हिन्दी" }).click();
  await settings.getByRole("button", { name: "Close settings" }).click();
  await expect(land.getByText("हाँ", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next", exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // and the other way round
  await page.getByRole("button", { name: "Settings & Configuration" }).click();
  await settings.getByRole("radiogroup", { name: "Survey language" }).getByRole("radio", { name: "English" }).click();
  await settings.getByRole("radiogroup", { name: "App language" }).getByRole("radio", { name: "हिन्दी" }).click();
  await page.keyboard.press("Escape");
  await expect(land.getByText("Yes", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "अगला", exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
});

// a public survey's link (hooks.py) is outside the app's own addresses
test("a survey/ link opens the survey at its own address", async ({ page }) => {
  await startSurvey(page, PROJECT_NAME);
  const address = new URL(page.url()).pathname;
  await page.goto(address.replace("/omniquery/", "/survey/"));
  await expect(page.locator("#section_heading")).toHaveText("People");
  expect(new URL(page.url()).pathname).toBe(address);
});
