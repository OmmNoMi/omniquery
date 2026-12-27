// Leaving a typed answer by tapping the next question: the tap must land. The page used to move
// between press and release (the Answered row came on, and the card scrolled itself up), so the
// first tap did nothing.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey, startSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test First Tap Project";
const TEMPLATE_TITLE = "UI Test First Tap Survey";

const question = (question_code, label_en, field_type, extra = {}) => ({ section_code: "SEC_1", question_code, label_en, field_type, ...extra });
const herd = { group_code: "ui_herd", group_title: "Herd size" };
const options_json = JSON.stringify(["Ajmer", "Jaipur", "Kota"]);

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) =>
    createSurvey(
      api,
      { project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" },
      {
        title: TEMPLATE_TITLE,
        sections: [{ section_code: "SEC_1", section_title: "Household" }],
        questions: [
          question("q1", "Village name", "Text"),
          question("q2", "District", "Single Choice (Dropdown)", { control_variant: "Combobox", options_json }),
          question("q3a", "Q3a. Cows", "Integer", herd),
          question("q3b", "Q3b. Goats", "Integer", herd),
          question("q4", "Market", "Single Choice (Dropdown)", { control_variant: "Combobox", options_json }),
          question("q5", "Stock", "Dynamic Grid"),
          question("q6", "Depot", "Single Choice (Dropdown)", { control_variant: "Combobox", options_json }),
        ],
      },
    ),
  );
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

// each card with typed answers, and the question tapped after it
const STEPS = [["#qc_q1", "q2"], ["#qc_ui_herd", "q4"], ["#qc_q5", "q6"]];

for (const [width, height] of [[375, 740], [1280, 800]]) {
  for (const [press, delay] of [["quick", 0], ["slow", 150]]) {
    test(`a ${press} tap out of a typed answer lands, at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));
      await startSurvey(page, PROJECT_NAME);
      for (const [card, next] of STEPS) {
        for (const input of await page.locator(`${card} input:visible`).all()) await input.fill("4");
        const list = page.locator(`#qc_${next} button[role=combobox]`);
        await list.scrollIntoViewIfNeeded();
        await page.waitForTimeout(400); // the surveyor looks up; any scroll of the page has ended
        const box = await list.boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { delay });
        await expect(list, `${next} opens on the first tap after ${card}`).toHaveAttribute("aria-expanded", "true", { timeout: 2000 });
        await page.locator(`#qc_${next} [role=option]`).first().click();
        await expect(list).toHaveText(/Ajmer/);
      }
    });
  }
}
