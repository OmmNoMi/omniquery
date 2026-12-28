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
        sections: [
          { section_code: "SEC_1", section_title: "Household" },
          { section_code: "SEC_2", section_title: "Turnover" },
        ],
        questions: [
          number("men", "Q1a. Men"),
          number("women", "Q1b. Women"),
          number("boys", "Q1c. Boys"),
          { ...number("village", "Village"), field_type: "Text" },
          { ...number("rent", "Monthly rent"), field_type: "Currency (INR)" },
          number("rooms", "Rooms in the house"),
          ...["Online platforms (%)", "Local traders and shopkeepers (%)"].map((label, i) => ({
            ...number(`sales_${i}`, `Q3${"ab"[i]}. ${label}`),
            field_type: "Single Choice (Radio)",
            options_json: JSON.stringify(["0%", "upto 15%", "upto 30%", "upto 45%", "upto 60%", "upto 75%", "upto 90%", "100%"]),
          })),
          ...["Do you own a phone?", "Do you use it for your business?"].map((label, i) => ({
            ...number(`phone_${i}`, `Q4${"ab"[i]}. ${label}`),
            field_type: "Single Choice (Radio)",
            options_json: JSON.stringify(["Yes", "No"]),
          })),
          { ...number("other_method", "Other record keeping method"), field_type: "Text" },
          { ...number("season_turnover", "Seasonal turnovers"), field_type: "Dynamic Grid" },
          { ...number("remarks", "Remarks"), field_type: "Text" },
          { ...number("past_turnover", "Past turnovers"), section_code: "SEC_2", field_type: "Dynamic Grid" },
          { ...number("closing", "Closing remarks"), section_code: "SEC_2", field_type: "Text" },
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

for (const [width, height] of [[375, 740], [1280, 800]]) {
  test(`a money question with taps and the keyboard at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await startSurvey(page, PROJECT_NAME);
    const card = page.locator("#qc_rent");
    const rent = card.locator("input");
    const rooms = page.locator("#qc_rooms input");
    const press = (key) => page.keyboard.press(key);

    await card.getByRole("button", { name: "Add ₹5,000" }).click();
    await expect(rent).toHaveValue("5000");
    await press("Enter");
    await expect(rent, "Enter after a tap goes to the amount box").toBeFocused();
    await expect(rent, "and adds nothing").toHaveValue("5000");
    await press("Enter");
    await expect(rooms, "Enter in the box goes to the next question").toBeFocused();
    await expect(rent).toHaveValue("5000");

    await rent.focus();
    await press("ArrowDown");
    await expect(rent, "Down leaves the amount alone").toHaveValue("5000");
    await expect(rent).toBeFocused();
    await press("ArrowUp");
    await expect(card.getByRole("button", { name: "Add ₹5,000" }), "Up goes to the amounts").toBeFocused();
    await press("ArrowLeft");
    await press("Space");
    await expect(rent).toHaveValue("6000");
    await press("Enter");
    await expect(rent, "Enter after Space goes to the amount box").toBeFocused();
    await press("ArrowUp");
    await press("ArrowDown");
    await expect(rent).toBeFocused();
    await expect(rent).toHaveValue("6000");
    await press("Enter");
    await expect(rooms).toBeFocused();

    await page.keyboard.type("4");
    await press("ArrowDown");
    await press("ArrowUp");
    await expect(rooms, "Up and Down leave a number question alone").toHaveValue("4");

    await card.getByRole("button", { name: "Clear" }).click();
    await expect(rent).toHaveValue("");
    await expect(rent).toBeFocused();
  });
}

for (const [width, height] of [[375, 740], [1280, 800]]) {
  test(`a table with years is entered through its years at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await startSurvey(page, PROJECT_NAME);
    const card = page.locator("#qc_season_turnover");
    const year = (name) => card.getByRole("radio", { name });
    const cell = (at) => card.locator(`input[data-cell="${at}"]`);
    const press = (key) => page.keyboard.press(key);

    await page.locator("#qc_other_method input").focus();
    await press("Enter");
    await expect(year("Year 1"), "Enter lands on the year, not in a number").toBeFocused();
    await page.waitForTimeout(500);
    await expect(year("Year 1")).toBeFocused();
    await expect(year("Year 1")).toBeInViewport({ ratio: 1 });
    await press("Enter");
    await expect(cell("0_0"), "Enter on the year goes to its first number").toBeFocused();
    await page.keyboard.type("4");

    // the years and Add Instance are one Tab stop, and the arrow keys go through them all
    const add = card.getByRole("button", { name: "Add Instance" });
    await press("Shift+Tab");
    await expect(year("Year 1"), "one Shift+Tab is back on the year").toBeFocused();
    await press("ArrowLeft");
    await expect(add).toBeFocused();
    await expect(year("Year 1"), "reaching Add Instance changes no year").toBeChecked();
    await expect(card.getByRole("radio"), "and adds none").toHaveCount(3);
    await press("ArrowRight");
    await expect(year("Year 1")).toBeFocused();
    await press("ArrowRight");
    await expect(year("Year 2")).toBeFocused();
    await expect(year("Year 2")).toBeChecked();
    await expect(cell("0_0"), "Year 2 has its own numbers").toHaveValue("");
    await press("ArrowLeft");
    await expect(cell("0_0")).toHaveValue("4");
    await press("ArrowRight");
    await press("Enter");
    await expect(cell("0_0")).toBeFocused();
    await page.keyboard.type("7");
    await expect(cell("0_0")).toHaveValue("7");

    // coming back lands on the year in use
    await page.locator("#qc_other_method input").focus();
    await press("Enter");
    await expect(year("Year 2")).toBeFocused();

    await press("ArrowRight");
    await expect(year("Year 3")).toBeFocused();
    await press("ArrowRight");
    await expect(add).toBeFocused();
    await expect(add).toBeInViewport({ ratio: 1 });
    await press("Shift+Tab");
    await expect(year("Year 3"), "Shift+Tab from Add Instance is the year in use").toBeFocused();
    await press("ArrowRight");
    await press("Enter");
    await expect(year("Year 4"), "a new year takes focus, so Enter does not add another").toBeFocused();
    await press("Enter");
    await expect(cell("0_0")).toBeFocused();
    await expect(card.getByRole("radio")).toHaveCount(4);

    await cell("2_2").focus();
    await press("Enter");
    await expect(page.locator("#qc_remarks input")).toBeFocused();
  });

  test(`a section that starts with a table opens on its years at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await startSurvey(page, PROJECT_NAME);
    await page.getByRole("button", { name: "Next", exact: true }).press("Enter");
    await expect(page.locator("#section_heading")).toHaveText("Turnover");
    await expect(page.locator("#qc_past_turnover").getByRole("radio", { name: "Year 1" })).toBeFocused();
  });
}

for (const width of [320, 375, 640, 768, 1280]) {
  test(`a table's questions and answers are all in view at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await startSurvey(page, PROJECT_NAME);
    await expect(page.locator("#qc_sales_0 [role=radio]")).toHaveCount(8);
    const rows = await page.locator("[data-subquestion-code]").evaluateAll((els) =>
      els.map((row) => {
        const box = (el) => el.getBoundingClientRect();
        const label = row.querySelector("label");
        const controls = [...row.querySelectorAll("button, input")].map(box);
        const [l, r] = [box(label), box(row)];
        return {
          code: row.dataset.subquestionCode,
          covered: controls.some((c) => c.left < l.right && c.right > l.left && c.top < l.bottom && c.bottom > l.top),
          cutOff: controls.some((c) => c.left < r.left || c.right > r.right),
          labelSpills: label.scrollWidth > label.clientWidth + 1 && getComputedStyle(label).display !== "inline",
          beside: controls[0].top < l.bottom,
        };
      }),
    );
    expect(rows.length).toBeGreaterThanOrEqual(7);
    expect(rows.filter((r) => r.covered || r.cutOff || r.labelSpills)).toEqual([]);
    if (width >= 768) expect(rows.find((r) => r.code === "phone_0").beside, "short answers stay beside the question").toBe(true);
  });
}

for (const scale of ["md", "lg", "xl"]) {
  test(`a table's title is never smaller than its rows at text size ${scale}`, async ({ page }) => {
    await startSurvey(page, PROJECT_NAME);
    await expect(page.locator("#qc_sales_0 [role=radio]")).toHaveCount(8);
    const [title, row] = await page.evaluate((size) => {
      document.documentElement.classList.remove("text-scale-sm", "text-scale-md", "text-scale-lg", "text-scale-xl");
      document.documentElement.classList.add(`text-scale-${size}`);
      const label = document.querySelector("#qc_sales_0 label");
      const px = (el) => parseFloat(getComputedStyle(el).fontSize);
      return [px(label.closest("[data-question-card]").querySelector(".question-title")), px(label)];
    }, scale);
    expect(title).toBeGreaterThanOrEqual(row);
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
  await page.evaluate(() => document.documentElement.setAttribute("data-scroll-changes-numbers", "yes"));
  expect((await scrollOver()).value).not.toBe("5");
});
