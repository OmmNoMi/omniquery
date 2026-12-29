// The Results page in Desk: what people answered, narrowed by status, with the same answers behind
// "Read the answers" and in the exported file, on a desktop and on a phone.
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Results Project";
const TEMPLATE_TITLE = "UI Test Results Survey";
// day, review step, water source, remark
const ANSWERS = [
  ["2026-12-01", "Approve", "Tap", "Clean water"],
  ["2026-12-01", "", "Tap", "Low pressure"],
  ["2026-12-03", "", "Well", "Far away"],
  ["2026-12-04", "Reject", "Well", "Entered twice"],
];
const SURVEYOR = "ui-results-interviewer@example.com";
let template;

const removeSurveyor = async (api) => {
  const { data: surveyors } = await api.get_list("OmniQuery Surveyor", ["name"], [["user", "=", SURVEYOR]]);
  for (const s of surveyors) await api.remove_doc("OmniQuery Surveyor", s.name);
  await api.remove_doc("User", SURVEYOR, true);
};

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    await createSurvey(
      api,
      { project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" },
      {
        title: TEMPLATE_TITLE,
        sections: [{ section_code: "SEC_1", section_title: "Water" }],
        questions: [
          { section_code: "SEC_1", question_code: "water", label_en: "Water source", field_type: "Single Choice (Radio)", options_json: JSON.stringify(["Tap", "Well"]) },
          { section_code: "SEC_1", question_code: "remarks", label_en: "Remarks", field_type: "Text" },
        ],
      },
    );
    template = (await api.get_list("OmniQuery Template", ["name"], [["title", "=", TEMPLATE_TITLE]])).data[0].name;
    await removeSurveyor(api);
    await api.insert_doc("User", { email: SURVEYOR, first_name: "Results", send_welcome_email: 0, roles: [{ role: "OmniQuery User" }] });
    const { name: surveyor } = await api.insert_doc("OmniQuery Surveyor", { user: SURVEYOR, surveyor_name: "Results Interviewer" });
    for (const [day, action, water, remarks] of ANSWERS) {
      const { name } = await api.insert_doc("OmniQuery Response", {
        idempotency_key: randomUUID(),
        survey_template: template,
        surveyor,
        template_version: 1,
        docstatus: 1,
        captured_at_local: `${day} 09:00:00`,
        items: Object.entries({ water, remarks }).map(([question_code, value_text]) => ({ question_code, question_label: question_code, value_text })),
      });
      if (action) await api.call("omniquery.omniquery.doctype.omniquery_response.omniquery_response.apply_response_workflow", { doc: name, action, reason: "UI test" });
    }
  });
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    await removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE);
    await removeSurveyor(api);
  });
});

const results = (page) => page.locator(".omniquery-results");
const question = (page, name) => results(page).locator("section").filter({ has: page.getByRole("heading", { name }) });
const open = async (page) => {
  await page.goto(`/desk/omniquery-analytics?survey_template=${template}`);
  await expect(question(page, "Water source")).toBeVisible();
};

for (const [width, height] of [[1280, 800], [375, 740]]) {
  test(`totals, shares and days at ${width}px, without the rejected answer`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await expect(question(page, "Water source")).toContainText("3 of 3 answered");
    await expect(question(page, "Water source").getByRole("listitem")).toHaveText([/Tap\s*2 \(67%\)/, /Well\s*1 \(33%\)/]);
    await expect(results(page).locator(".result-totals li")).toHaveText([/3\s*Answers/, /2\s*To review/, /1\s*Approved/, /1\s*Rejected/]);
    // the day without answers is drawn too, so the gap shows
    await expect(results(page).locator(".result-days .x.axis text")).toHaveCount(3);
    await expect(results(page).getByRole("img", { name: /: 2, .*: 1$/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${width}.png`, fullPage: true });
  });
}

test("the status filter is reached by name and counts only that status", async ({ page }) => {
  await open(page);
  for (const name of ["Project", "Survey", "Status"]) await expect(page.getByRole("combobox", { name, exact: true })).toBeVisible();
  for (const name of ["From Date", "To Date"]) await expect(page.getByRole("textbox", { name, exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("Rejected");
  await expect(question(page, "Water source")).toContainText("1 of 1 answered");
});

test("Read the answers opens the answers that were counted", async ({ page }) => {
  await open(page);
  const link = question(page, "Remarks").getByRole("link", { name: "Read the answers" });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/omniquery-response/);
  await expect
    .poll(() => page.evaluate(() => (window.cur_list?.doctype === "OmniQuery Response" ? window.cur_list.data.map((r) => r.survey_status).sort() : [])))
    .toEqual(["Approved", "Submitted", "Submitted"]);
});

test("the exported file holds the answers on screen", async ({ page }) => {
  await open(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
  const file = await readFile(await download.path(), "utf8");
  expect(file.trim().split("\n")).toHaveLength(4);
  expect(file).toContain("Water source");
  expect(file).toContain("Low pressure");
  expect(file).not.toContain("Entered twice");
});
