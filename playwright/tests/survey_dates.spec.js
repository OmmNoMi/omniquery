// A date question that starts with today and refuses a later day, in a real browser.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey, startSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Dates Project";
const TEMPLATE_TITLE = "UI Test Dates Survey";

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) =>
    createSurvey(
      api,
      { project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" },
      {
        title: TEMPLATE_TITLE,
        sections: [{ section_code: "SEC_1", section_title: "Visit" }, { section_code: "SEC_2", section_title: "Close" }],
        questions: [
          { section_code: "SEC_1", question_code: "visit", label_en: "Survey Date", field_type: "Date", is_mandatory: 0, validation_rules_json: JSON.stringify({ default: "today", max: "today" }) },
          { section_code: "SEC_2", question_code: "remarks", label_en: "Remarks", field_type: "Text", is_mandatory: 0 },
        ],
      },
    ),
  );
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

test("a survey date starts with today and holds the surveyor on a later day", async ({ page }) => {
  await startSurvey(page, PROJECT_NAME);
  const date = page.locator('#qc_visit input[type="date"]');
  const day = (offset) =>
    page.evaluate((n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
    }, offset);
  const next = page.getByRole("button", { name: /^Next/ }).last();

  await expect(date).toHaveValue(await day(0));
  await expect(date).toHaveAttribute("max", await day(0));

  await date.fill(await day(1));
  await next.click();
  await expect(page.locator("#qc_visit")).toContainText("Choose today or an earlier date");
  await expect(date).toBeVisible();

  await date.fill(await day(-3));
  await expect(page.locator("#qc_visit")).not.toContainText("Choose today or an earlier date");
  await next.click();
  await expect(page.locator("#qc_remarks")).toBeVisible();
});
