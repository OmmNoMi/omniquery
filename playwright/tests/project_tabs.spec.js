// The project page's tabs (#17): frappe-ui Tabs, one tab stop, arrow keys, and a strip that never
// clips a tab or shows a scrollbar, at desktop and phone widths. The header and the strip stay at
// the top while the page scrolls (#141).
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey, openProject } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Tabs Project";
const TEMPLATE_TITLE = "UI Test Tabs Survey";
// long enough that the Guide tab scrolls the page on a phone and on a desktop
const SOP = "<p>Introduce yourself before the first question.</p>" + "<p>Read each question exactly as it is written.</p>".repeat(60);

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) =>
    createSurvey(
      api,
      {
        project_name: PROJECT_NAME,
        grantor_organization: "UI Test Grantor",
        support_email: "helpdesk@example.org",
        helpline_phone: "+91 1800 000 111",
        sop_sections: SOP,
      },
      {
        title: TEMPLATE_TITLE,
        sections: [{ section_code: "SEC_1", section_title: "Basic section" }],
        questions: [{ section_code: "SEC_1", question_code: "q1", label_en: "Question 1" }],
      },
    ),
  );
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

for (const [width, height] of [[1280, 900], [375, 812]]) {
  test(`tabs at ${width}px: one tab stop, arrow keys, nothing clipped`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openProject(page, PROJECT_NAME);
    const tablist = page.getByRole("tablist");
    const surveys = page.getByRole("tab", { name: /Surveys in this Project \(1\)/ });
    const sops = page.getByRole("tab", { name: "Field SOPs & Protocols" });
    await expect(page.getByRole("tab")).toHaveCount(2);

    // the helpline is one action in the header, with no tab of its own
    await expect(page.locator("a[href^='tel:']")).toHaveCount(1);
    await expect(page.locator("a[href^='mailto:']")).toHaveCount(1);

    // Tab from the back button reaches the selected tab, and only it
    await page.getByRole("button", { name: /Back to Dashboard/ }).focus();
    let reached = false;
    for (let i = 0; i < 20 && !reached; i++) {
      await page.keyboard.press("Tab");
      reached = await surveys.evaluate((el) => el === document.activeElement);
      expect(await sops.evaluate((el) => el === document.activeElement)).toBe(false);
    }
    expect(reached).toBe(true);
    await expect(surveys).toHaveAttribute("aria-selected", "true");

    // ArrowRight moves focus and selection, and the panel follows
    await page.keyboard.press("ArrowRight");
    await expect(sops).toBeFocused();
    await expect(sops).toHaveAttribute("aria-selected", "true");
    await expect(surveys).toHaveAttribute("aria-selected", "false");
    await expect(page.getByRole("tabpanel")).toContainText("Introduce yourself before the first question.");

    // the next Tab leaves the tablist for the panel, not the other tab
    await page.keyboard.press("Tab");
    await expect(page.getByRole("tabpanel")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(sops).toBeFocused();

    // every tab sits fully inside the strip, which shows no scrollbar
    // (measured again until it holds: the page widens as it opens)
    await expect(async () => {
      const strip = await tablist.boundingBox();
      for (const tab of [surveys, sops]) {
        const box = await tab.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(strip.x);
        expect(box.x + box.width).toBeLessThanOrEqual(strip.x + strip.width + 0.5);
      }
      const { scrollWidth, clientWidth, scrollbar } = await tablist.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        scrollbar: el.offsetHeight - el.clientHeight - parseFloat(getComputedStyle(el).borderBottomWidth),
      }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
      expect(scrollbar).toBe(0);
    }).toPass({ timeout: 5000 });
  });
}

test("on a phone too narrow for the tabs, the strip scrolls to the one that has focus", async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 640 });
  await openProject(page, PROJECT_NAME);
  await page.getByRole("tab").first().focus();
  await page.keyboard.press("ArrowRight");
  const sops = page.getByRole("tab", { name: "Field SOPs & Protocols" });
  await expect(sops).toBeFocused();
  await expect(sops).toBeInViewport({ ratio: 1 });
  // the selected tab's line is inside the strip, not cut off at its edge
  const line = page.getByRole("tablist").locator("[data-slot=tab-indicator]");
  await expect(async () => {
    const strip = await page.getByRole("tablist").evaluate((el) => el.getBoundingClientRect().top + el.clientHeight);
    const box = await line.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(strip + 0.1);
  }).toPass({ timeout: 5000 });
  // the strip clips whatever is outside it, so the ring is drawn inside the tab
  const ring = await sops.evaluate((el) => {
    const { outlineColor, outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(el);
    return `${outlineColor} ${outlineStyle} ${outlineWidth} ${outlineOffset}`;
  });
  expect(ring).toBe("rgb(5, 150, 105) solid 2px -2px");
});

for (const [width, height] of [[1280, 700], [375, 640]]) {
  test(`header and tab strip stay at the top while the page scrolls, at ${width}px (#141)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openProject(page, PROJECT_NAME);
    const tablist = page.getByRole("tablist");
    await page.getByRole("tab", { name: "Field SOPs & Protocols" }).click();
    await expect(page.getByRole("tabpanel")).toContainText("Read each question exactly as it is written.");
    const header = page.locator("header").first();

    await page.mouse.wheel(0, 1500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);

    // overflow-x: hidden on #app or the shell made them scroll containers, so both scrolled away
    const headerBox = await header.boundingBox();
    const stripBox = await tablist.boundingBox();
    expect(headerBox.y).toBe(0);
    // the strip sits right under the header: both read --app-header-height (#146)
    expect(Math.abs(stripBox.y - (headerBox.y + headerBox.height))).toBeLessThanOrEqual(1);
    // clip still keeps the page from scrolling sideways
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
