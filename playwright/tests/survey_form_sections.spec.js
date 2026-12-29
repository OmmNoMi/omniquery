// The survey form in Desk with OmniDesk's cards: the questions stand under their sections, and a
// section named on this form shows its new name at once.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, removeSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Sections Project";
const TEMPLATE_TITLE = "UI Test Sections Survey";
let template;

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    await removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE);
    const project = await api.insert_doc("OmniQuery Project", { status: "Active", project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" });
    const question = (section_code, question_code, label_en) => ({ section_code, question_code, label_en, field_type: "Text" });
    // a draft, because a published survey's sections cannot be renamed
    ({ name: template } = await api.insert_doc("OmniQuery Template", {
      version: 1,
      project: project.name,
      title: TEMPLATE_TITLE,
      sections: [{ section_code: "SEC_1", section_title: "Water" }, { section_code: "SEC_2", section_title: "Food" }, { section_code: "SEC_3", section_title: "Health" }],
      questions: [question("SEC_1", "source", "Water source"), question("SEC_1", "tank", "Tank size"), question("SEC_2", "meals", "Meals a day")],
    }));
  });
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

test("questions stand under their sections, which take a new name at once", async ({ page }) => {
  await page.goto(`/desk/omniquery-template/${template}`);
  await page.waitForFunction(() => window.cur_frm?.doc?.questions?.length === 3);
  test.skip(!(await page.evaluate(() => "omnidesk" in frappe.boot.versions)), "OmniDesk is not installed");
  await page.getByRole("tab", { name: "Questions" }).click();

  const heading = (name) => page.getByRole("heading").getByRole("button", { name });
  await expect(heading(/^Water\s*, 2 rows$/)).toHaveAttribute("aria-expanded", "true");
  await expect(heading(/^Food\s*, 1 row$/)).toBeVisible();
  await expect(heading(/^Health\s*, 0 rows$/)).toBeVisible();

  await page.evaluate(() => {
    const [section] = cur_frm.doc.sections;
    return frappe.model.set_value(section.doctype, section.name, "section_title", "Clean water");
  });
  await expect(heading(/^Clean water\s*, 2 rows$/)).toBeVisible();
});
