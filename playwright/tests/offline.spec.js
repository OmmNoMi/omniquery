// The app with no signal, in a real browser: one visit is enough for the page, its built files and a
// survey to open again, and an answer typed offline is still there after a reload.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey, openProject, startSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Offline Project";
const TEMPLATE_TITLE = "UI Test Offline Survey";

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) =>
    createSurvey(
      api,
      { project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" },
      {
        title: TEMPLATE_TITLE,
        sections: [{ section_code: "SEC_1", section_title: "Household" }],
        questions: [{ section_code: "SEC_1", question_code: "village", label_en: "Village", field_type: "Text", is_mandatory: 0 }],
      },
    ),
  );
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

test("after one visit the app and a survey open without a signal, and keep what is typed", async ({ page, context }) => {
  await openProject(page, PROJECT_NAME);
  await page.evaluate(() => navigator.serviceWorker.ready);

  await context.setOffline(true);
  await page.reload();
  await startSurvey(page, PROJECT_NAME);
  const village = page.getByRole("textbox", { name: "Village" });
  await village.fill("Rampur");
  await village.blur();
  await page.waitForTimeout(1500); // the draft is saved a moment after typing stops
  await page.reload();
  await expect(village).toHaveValue("Rampur");
});
