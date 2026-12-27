// A table of numbers with the keyboard alone, in a real browser: one Tab stop a row, Up and Down
// between the rows, Left and Right step the number, and Enter on to the next row and then the next
// question. And scrolling the page over a selected number, which must leave it alone.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey, startSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Table Keys Project";
const TEMPLATE_TITLE = "UI Test Table Keys Survey";
const number = (question_code, label_en) => ({ section_code: "SEC_1", question_code, label_en, field_type: "Integer", is_mandatory: 0 });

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
          number("men", "Q1a. Men"),
          number("women", "Q1b. Women"),
          number("boys", "Q1c. Boys"),
          { ...number("village", "Village"), field_type: "Text" },
        ],
      },
    ),
  );
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

for (const [width, height] of [[375, 740], [1280, 800]]) {
  test(`a table of numbers with the keyboard at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await startSurvey(page, PROJECT_NAME);
    const box = (code) => page.locator(`#qc_${code} input`);
    const press = (key) => page.keyboard.press(key);

    await box("men").focus();
    await press("Tab");
    await expect(box("women")).toBeFocused();
    await press("Tab");
    await expect(box("boys")).toBeFocused();
    await press("Shift+Tab");
    await expect(box("women")).toBeFocused();

    await press("ArrowUp");
    await expect(box("men")).toBeFocused();
    await page.keyboard.type("12");
    await page.waitForTimeout(500);
    await expect(box("men"), "typing stays in the row").toBeFocused();
    await expect(box("men")).toHaveValue("12");
    await press("ArrowDown");
    await expect(box("women")).toBeFocused();
    await expect(box("men"), "Down leaves the number alone").toHaveValue("12");
    await press("Enter");
    await expect(box("boys")).toBeFocused();
    await page.locator("#qc_women").getByRole("button", { name: "Increase: Women" }).click();
    await expect(box("women")).toHaveValue("1");

    await box("women").focus();
    await press("ArrowRight");
    await press("ArrowRight");
    await expect(box("women")).toHaveValue("3");
    await press("ArrowLeft");
    await expect(box("women")).toHaveValue("2");
    await press("Shift+ArrowLeft");
    await expect(box("women"), "Shift+Left selects text").toHaveValue("2");
    await expect(box("women")).toBeFocused();

    await box("boys").focus();
    await press("Enter");
    await expect(box("village")).toBeFocused();
    await press("Shift+Tab");
    await expect(box("boys")).toBeFocused();
  });
}

test("scrolling over a selected number scrolls the page, and changes the number only when the setting is on", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await startSurvey(page, PROJECT_NAME);
  const box = page.locator("#qc_women input");
  const scrollOver = async () => {
    await box.fill("5");
    await box.hover();
    const before = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, 40);
    await page.waitForTimeout(500);
    await expect(box).toBeFocused();
    return { value: await box.inputValue(), scrolled: (await page.evaluate(() => window.scrollY)) - before };
  };

  const off = await scrollOver();
  expect(off.value).toBe("5");
  expect(off.scrolled).toBeGreaterThan(0);

  // what the page carries when OmniQuery Settings has it on (test_portal_page_boot.py)
  await page.evaluate(() => document.documentElement.setAttribute("data-scroll-changes-numbers", ""));
  expect((await scrollOver()).value).not.toBe("5");
});
