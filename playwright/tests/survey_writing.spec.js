// Writing a survey in Desk as its author does: a question typed with the keyboard alone, translated from
// its own button with changes that are not saved yet, published, and changed later in a new version.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, removeSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Writing Project";
const TEMPLATE_TITLE = "UI Test Writing Survey";
let template;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    await removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE);
    const project = await api.insert_doc("OmniQuery Project", {
      status: "Active", project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor",
      supported_languages: [{ language: "hi" }, { language: "mr" }],
    });
    ({ name: template } = await api.insert_doc("OmniQuery Template", {
      version: 1, project: project.name, title: TEMPLATE_TITLE,
      sections: [{ section_code: "SEC_1", section_title: "Water" }],
      questions: [
        { section_code: "SEC_1", question_code: "source", label_en: "Water source", field_type: "Single Choice (Radio)", options_json: "Well\nTap" },
        { section_code: "SEC_1", question_code: "litres", label_en: "Water carried", field_type: "Range (Slider)", validation_rules_json: '{"min": 0, "max": 200, "unit": "litres"}' },
      ],
    }));
  });
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

const questions = (page) => page.evaluate(() => cur_frm.doc.questions.map((q) => q.label_en));

async function openQuestions(page) {
  await page.goto(`/desk/omniquery-template/${template}`);
  await page.waitForFunction((name) => window.cur_frm?.doc?.name === name, template);
  test.skip(!(await page.evaluate(() => "omnidesk" in frappe.boot.versions)), "OmniDesk is not installed");
  await page.getByRole("tab", { name: "Questions" }).click();
}

test("a question is added with the keyboard alone, and Escape leaves none behind", async ({ page }) => {
  await openQuestions(page);
  const dialog = page.getByRole("dialog");
  const press = (key) => page.keyboard.press(key);
  const add = page.locator("[data-fieldname=questions]").getByRole("button", { name: /^Add/ }).last();

  await add.focus();
  await press("Enter");
  const label = dialog.getByRole("textbox", { name: "Question", exact: true });
  await expect(label).toBeFocused();
  await press("Escape");
  await expect(dialog).toBeHidden();
  expect(await questions(page)).toHaveLength(2);

  await add.focus();
  await press("Enter");
  await expect(label).toBeFocused();
  await page.keyboard.type("Date of the visit");
  await press("Tab");
  await expect(dialog.getByRole("combobox", { name: "Answer Type" })).toBeFocused();
  await page.keyboard.type("Date");
  const today = dialog.getByRole("checkbox", { name: "Starts With Today's Date" });
  await expect(today).toBeVisible();
  await today.focus();
  await press("Space");
  await dialog.getByRole("button", { name: "Add", exact: true }).focus();
  await press("Enter");
  await expect(dialog).toBeHidden();
  expect(await questions(page)).toEqual(["Water source", "Water carried", "Date of the visit"]);

  await page.evaluate(() => cur_frm.save());
  await page.waitForFunction(() => !cur_frm.is_dirty());
  expect(await page.evaluate(() => JSON.parse(cur_frm.doc.questions[2].validation_rules_json).default)).toBe("today");
});

test("each question is translated from its own button, on to the next that needs it", async ({ page }) => {
  await openQuestions(page);
  const dialog = page.getByRole("dialog");
  const box = (name) => dialog.getByRole("textbox", { name, exact: true });
  await page.evaluate(() => {
    const row = cur_frm.doc.questions[1];
    return frappe.model.set_value(row.doctype, row.name, "label_en", "Water carried home");
  });

  await page.locator("[data-fieldname=questions]").getByRole("button", { name: /^Translate/ }).nth(1).click();
  await expect(box("Water carried home"), "the changed wording was saved first").toBeFocused();
  await page.keyboard.type("घर लाया पानी");
  await page.keyboard.press("Enter");
  await expect(box("litres")).toBeFocused();
  await page.keyboard.type("लीटर");

  // another language would lose what is typed, so it asks; No keeps the text and the language
  const language = dialog.getByRole("combobox", { name: "Language" });
  await language.selectOption("mr");
  await page.getByRole("dialog").getByRole("button", { name: "No", exact: true }).click();
  await expect(box("litres")).toHaveValue("लीटर");
  await expect(language).toHaveValue("hi");

  await dialog.getByRole("button", { name: "Save and Next" }).click();
  await expect(box("Date of the visit")).toBeFocused();
  await dialog.getByRole("button", { name: "Previous" }).click();
  await expect(box("Water carried home")).toHaveValue("घर लाया पानी");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const { questions: wording } = await page.evaluate((template_name) =>
    frappe.xcall("omniquery.api.survey.get_translations", { template_name, language_code: "hi" }), template);
  expect(wording[1]).toMatchObject({ translated_label: "घर लाया पानी", translated_unit: "लीटर" });
});

test("a library question is found and added with the keyboard, with its kind of answer", async ({ page }) => {
  await openQuestions(page);
  // saved nowhere: the page is left with the change unsaved
  const before = await questions(page);
  await page.locator("[data-fieldname=questions]").getByRole("button", { name: "Add From Library" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add Questions From the Library" });
  await expect(dialog.getByRole("combobox", { name: "Belongs To" })).toBeVisible();
  await dialog.getByRole("combobox", { name: "Belongs To" }).selectOption({ label: "Platform" });
  await dialog.getByRole("combobox", { name: "Kind of Answer" }).selectOption("Choice (Single)");
  const found = dialog.getByRole("checkbox", { name: /Pick one: .*Platform/ });
  await expect(found.first()).toBeVisible();
  const asked = (await found.first().getAttribute("aria-label")) || "";

  await dialog.getByRole("textbox", { name: "Search" }).press("Enter");
  await expect(found.first()).toBeFocused();
  await page.keyboard.press("Space");
  await dialog.getByRole("button", { name: "Add 1 Question" }).press("Enter");
  await expect(dialog).toBeHidden();
  await page.waitForFunction((count) => cur_frm.doc.questions.length === count + 1, before.length);
  const added = await page.evaluate(() => cur_frm.doc.questions.find((q) => q.question));
  expect(added.field_type).toBe("Single Choice (Radio)");
  expect(asked).toContain(added.label_en);
});

test("a reworded question offers the translation it had, to keep, correct or leave", async ({ page }) => {
  await openQuestions(page);
  const asks = page.getByRole("dialog", { name: "Does the Translation Still Fit?" });
  const reword = (words) => page.evaluate((label) => {
    const row = cur_frm.doc.questions[1];
    return frappe.model.set_value(row.doctype, row.name, "label_en", label);
  }, words);
  const save = () => page.evaluate(() => void cur_frm.save());
  const label = () => page.evaluate(() => JSON.parse(cur_frm.doc.compiled_schema_json).questions[1].label_translations.hi);

  await reword("Water brought home");
  await save();
  const box = asks.getByRole("textbox", { name: "Water brought home" });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("घर लाया पानी");
  await expect(box).toHaveAttribute("lang", "hi");
  await expect(box).not.toHaveAttribute("maxlength");
  await expect(asks).toContainText("Before: Water carried home");
  await asks.getByRole("button", { name: "Save Translation" }).click();
  await expect(asks).toBeHidden();
  expect(await label()).toBe("घर लाया पानी");

  // left for later: the new words are shown in English, and the old ones still have their translation
  await reword("Water used in a day");
  await save();
  await expect(asks).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(asks).toBeHidden();
  expect(await label()).not.toBe("घर लाया पानी");
  await reword("Water brought home");
  await save();
  await page.waitForFunction(() => !cur_frm.is_dirty());
  await expect(asks).toBeHidden();
  expect(await label()).toBe("घर लाया पानी");

  // Translate saves first, so it asks first and then opens its own window
  await reword("Water carried home today");
  await page.locator("[data-fieldname=questions]").getByRole("button", { name: /^Translate/ }).nth(1).click();
  await asks.getByRole("textbox").fill("आज घर लाया पानी");
  await asks.getByRole("button", { name: "Save Translation" }).click();
  await expect(asks).toBeHidden();
  const translate = page.getByRole("dialog");
  const today = translate.getByRole("textbox", { name: "Water carried home today", exact: true });
  await expect(today).toHaveValue("आज घर लाया पानी");
  await expect(today).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(translate).toBeHidden();
});

test("a published survey is changed in a new version that keeps its translations", async ({ page }) => {
  await openQuestions(page);
  await page.getByRole("button", { name: "Publish" }).click();
  // what is still open is said before the questions are fixed
  const check = page.getByRole("dialog", { name: "Publish This Survey?" });
  await expect(check).toContainText("texts are still in English");
  await expect(check).toContainText("no surveyors yet");
  await check.getByRole("button", { name: "Publish", exact: true }).click();
  await page.waitForFunction(() => cur_frm.doc.docstatus === 1);
  await page.getByRole("button", { name: "Edit as New Version" }).click();
  await page.waitForFunction(() => cur_frm.is_new() && cur_frm.doc.amended_from);
  await page.evaluate(() => cur_frm.save());
  await page.waitForFunction(() => !cur_frm.is_new());

  const [version, wording] = await page.evaluate(async () => [
    cur_frm.doc.version,
    await frappe.xcall("omniquery.api.survey.get_translations", { template_name: cur_frm.doc.name, language_code: "hi" }),
  ]);
  expect(version).toBe(2);
  expect(wording.questions[1].translated_label).toBe("आज घर लाया पानी");

  // a choice called something else is still the same answer, once the author says so
  await page.evaluate(() => {
    const row = cur_frm.doc.questions[0];
    frappe.model.set_value(row.doctype, row.name, "options_json", "Dug well\nTap");
    cur_frm.save();
  });
  const renamed = page.getByRole("dialog", { name: "New Name or New Choice?" });
  await renamed.getByRole("button", { name: "Save" }).click();
  await page.waitForFunction(() => cur_frm.doc.questions[0].renamed_choices && !cur_frm.is_dirty());
  const [source] = await page.evaluate(() => JSON.parse(cur_frm.doc.compiled_schema_json).questions);
  expect(source.options).toEqual(["Well", "Tap"]);
  expect(source.options_translations.en).toEqual(["Dug well", "Tap"]);
});

test("a question added from the top goes into a section", async ({ page }) => {
  await openQuestions(page);
  const section = await page.evaluate(async () => {
    const row = cur_frm.add_child("questions");
    await cur_frm.script_manager.trigger("questions_add", row.doctype, row.name);
    return row.section_code;
  });
  expect(section).toBe("SEC_1");
});

test("the first save of a survey keeps its author on the Questions tab", async ({ page }) => {
  await openQuestions(page);
  const project = await page.evaluate(() => cur_frm.doc.project);
  await page.evaluate((values) => frappe.new_doc("OmniQuery Template", values), { title: TEMPLATE_TITLE, project });
  await page.waitForFunction((title) => cur_frm.is_new() && cur_frm.doc.title === title, TEMPLATE_TITLE);
  const tab = page.getByRole("tab", { name: "Questions" });
  await tab.click();
  await page.evaluate(() => cur_frm.save());
  await page.waitForFunction(() => !cur_frm.is_new());
  // not aria-selected: Frappe leaves it on the first tab (AGENTS.md)
  await expect(page.locator("[data-fieldname=questions]").getByRole("button", { name: /^Add/ }).last()).toBeVisible();
});
