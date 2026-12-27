// Yes/No, Time, Long Text and location questions in a real browser, on a phone and a desktop, in light
// and dark: each has its own control, takes an answer, and our green button reads on its card.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey, startSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Question Controls Project";
const TEMPLATE_TITLE = "UI Test Question Controls Survey";
const ACTIVITIES = JSON.stringify(["Grocery", "Flour mill", "Tailoring", "Transport", "Tent house"]);

test.describe.configure({ mode: "serial" });
test.use({ geolocation: { latitude: 26.9124, longitude: 75.7873, accuracy: 8 }, permissions: ["geolocation"] });

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) =>
    createSurvey(
      api,
      { project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" },
      {
        title: TEMPLATE_TITLE,
        sections: [{ section_code: "SEC_1", section_title: "Household" }],
        questions: [
          { section_code: "SEC_1", question_code: "q1", label_en: "Has electricity?", field_type: "Single Choice (Radio)", control_variant: "Switch" },
          { section_code: "SEC_1", question_code: "q2", label_en: "Visit time", field_type: "Time" },
          { section_code: "SEC_1", question_code: "q3", label_en: "Remarks", field_type: "Long Text" },
          { section_code: "SEC_1", question_code: "q4", label_en: "Where is the house?", field_type: "GPS Location" },
          { section_code: "SEC_1", question_code: "q5", label_en: "House rent", field_type: "Currency (INR)" },
          { section_code: "SEC_1", question_code: "q6", label_en: "Years of membership", field_type: "Range (Slider)" },
          { section_code: "SEC_1", question_code: "q7", label_en: "How good is the road?", field_type: "Rating (1-5)" },
          { section_code: "SEC_1", question_code: "q8", label_en: "Village", field_type: "Text" },
          { section_code: "SEC_1", question_code: "q9", label_en: "Main activities", field_type: "Multiple Choice (Checkbox)", control_variant: "Combobox", options_json: ACTIVITIES },
          { section_code: "SEC_1", question_code: "q10", label_en: "Market", field_type: "Single Choice (Dropdown)", control_variant: "Combobox", options_json: ACTIVITIES },
          { section_code: "SEC_1", question_code: "q11", label_en: "Notes", field_type: "Text" },
        ],
      },
    ),
  );
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

// the contrast of an element's text on its own background
const contrast = (locator) =>
  locator.evaluate((el) => {
    const { color, backgroundColor } = getComputedStyle(el);
    const lum = (c) => c.match(/[\d.]+/g).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const [hi, lo] = [lum(color), lum(backgroundColor)].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  });

for (const [width, height, theme] of [[375, 740, "light"], [375, 740, "dark"], [1280, 800, "light"], [1280, 800, "dark"]]) {
  test(`each question has its own control at ${width}px, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript((t) => localStorage.setItem("omniquery_theme", t), theme);
    await startSurvey(page, PROJECT_NAME);

    const yesNo = page.locator("#qc_q1").getByRole("radio");
    await expect(yesNo).toHaveCount(2);
    for (const choice of await yesNo.all()) await expect(choice).toHaveAttribute("aria-checked", "false");
    await yesNo.last().click();
    await expect(yesNo.last()).toHaveAttribute("aria-checked", "true");

    await page.locator("#qc_q2 input[type='time']").fill("14:30");

    const remarks = page.locator("#qc_q3 textarea");
    await remarks.click();
    await page.keyboard.type("one");
    await page.keyboard.press("Enter");
    await page.keyboard.type("two");
    await expect(remarks).toHaveValue("one\ntwo");

    const capture = page.locator("#qc_q4").getByRole("button", { name: "Capture GPS" });
    await capture.focus();
    // a Button fades between colours
    await page.waitForTimeout(400);
    expect(await contrast(capture)).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Enter");
    await expect(page.locator("#qc_q4").getByRole("status")).toContainText("26.9124, 75.7873");
    await expect(page.locator("#qc_q4").getByRole("button", { name: "Retry GPS" })).toBeFocused();

    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "nothing runs off the side").toBeLessThanOrEqual(0);
  });
}

test("a focused text field has a ring, and focus mode's buttons are big enough to tap", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await startSurvey(page, PROJECT_NAME);
  for (const field of ["#qc_q2 input", "#qc_q3 textarea", "#qc_q5 input"]) {
    await page.locator(field).first().focus();
    await expect(page.locator(field).first(), field).toHaveCSS("outline", "rgb(5, 150, 105) solid 2px");
    // iOS zooms the page into a field with smaller text
    expect(parseFloat(await page.locator(field).first().evaluate((el) => getComputedStyle(el).fontSize)), field).toBeGreaterThanOrEqual(16);
  }
  await page.locator("button[aria-haspopup=menu]").filter({ hasText: /Standard|Auto|Full|Focus/ }).last().click();
  await page.getByRole("menuitemcheckbox", { name: "Focus form" }).click();
  const next = page.locator("[data-focus-mode] footer").getByRole("button", { name: "Next" });
  await expect(next).toBeVisible();
  expect((await next.boundingBox()).height).toBeGreaterThanOrEqual(44);
});

test("Enter on a number choice or a star rating keeps the answer and moves to the next question", async ({ page }) => {
  await startSurvey(page, PROJECT_NAME);
  const years = page.locator("#qc_q6").getByRole("radio", { name: "6", exact: true });
  await years.click();
  await expect(years).toBeFocused();
  await page.keyboard.press("Enter");
  const stars = page.locator("#qc_q7").getByRole("radio");
  await expect(stars.first()).toBeFocused();
  await expect(years).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowRight");
  await expect(stars.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#qc_q8 input")).toBeFocused();
  await expect(stars.nth(1)).toHaveAttribute("aria-checked", "true");
});

test("a dropdown list by keyboard alone: Space ticks, Enter moves to the next question", async ({ page }) => {
  await startSurvey(page, PROJECT_NAME);
  const list = page.locator("#qc_q9 button[role=combobox]");
  const ticked = page.locator("#qc_q9 [role=option][aria-selected=true]");
  await page.locator("#qc_q8 input").click();
  await page.keyboard.press("Enter");
  await expect(list).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator("#qc_q9 input")).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(ticked).toHaveText(["Grocery", "Flour mill"]);
  await page.keyboard.type("tent h");
  await page.keyboard.press("Enter");
  await expect(page.locator("#qc_q9 input")).toHaveValue("");
  await expect(ticked).toHaveText(["Grocery", "Flour mill", "Tent house"]);
  await page.keyboard.press("Enter");

  const market = page.locator("#qc_q10 button[role=combobox]");
  await expect(market).toBeFocused();
  await expect(list).toHaveAttribute("aria-expanded", "false");
  await expect(list).toContainText("+2");
  await page.keyboard.press("Enter");
  await expect(page.locator("#qc_q10 input")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator("#qc_q11 input")).toBeFocused();
  await expect(market).toContainText("Flour mill");

  // back on an answered list, Enter moves on again; after a click on an option, so does Enter
  await list.focus();
  await page.keyboard.press("Enter");
  await expect(market).toBeFocused();
  await list.click();
  await page.locator("#qc_q9 [role=option]").nth(2).click();
  await page.keyboard.press("Enter");
  await expect(market).toBeFocused();
  await expect(list).toContainText("+3");
});
