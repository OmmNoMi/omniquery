// A survey saved on the device opens at once and is then refreshed from the server. Leaving it
// before that answer must hold: the answer used to open the survey again over the next page.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import {
	withApi,
	createSurvey,
	removeSurvey,
	openProject,
	startSurvey,
} from "../support/omniquery.js";

const SECTION = { section_code: "SEC_1", section_title: "Basic section" };
const SURVEYS = [
	{
		project: "UI Test Slow Empty Project",
		title: "UI Test Slow Empty Survey",
		questions: [],
		leave: (page) => page.getByRole("button", { name: "All surveys" }).click(),
	},
	{
		project: "UI Test Slow Project",
		title: "UI Test Slow Survey",
		questions: [
			{
				question_code: "ui_note",
				section_code: "SEC_1",
				field_type: "Text",
				label_en: "Note",
			},
		],
		leave: async (page) => {
			await page.getByRole("button", { name: "Return to Home" }).click();
			await page.getByRole("dialog").getByRole("button", { name: /Exit/ }).click();
		},
	},
];

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
	await withApi({ playwright, baseURL, storageState }, async (api) => {
		for (const { project, title, questions } of SURVEYS) {
			await createSurvey(
				api,
				{ project_name: project, grantor_organization: "UI Test Grantor" },
				{ title, sections: [SECTION], questions }
			);
		}
	});
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
	await withApi({ playwright, baseURL, storageState }, async (api) => {
		for (const { project, title } of SURVEYS) await removeSurvey(api, project, title);
	});
});

for (const { project, title, leave } of SURVEYS) {
	test(`${title}: left before the server answers, it stays closed`, async ({ page }) => {
		await startSurvey(page, project); // saves it on the device
		await openProject(page, project);

		let answer;
		const held = new Promise((resolve) => (answer = resolve));
		await page.route(/omniquery\.api\.survey\.get_schema/, async (route) => {
			await held;
			await route.continue();
		});
		const answered = page.waitForResponse(/omniquery\.api\.survey\.get_schema/);
		await page.getByRole("button", { name: "Start Survey" }).click();
		await expect(page.locator("#section_heading")).toBeVisible();
		await leave(page);
		const catalog = page.getByRole("button", { name: /Project details/ }).first();
		await expect(catalog).toBeVisible();

		answer();
		await (await answered).finished();
		await page.waitForTimeout(1000); // nothing should happen, so there is nothing to wait for
		await expect(page.locator("#section_heading")).toHaveCount(0);
		await expect(catalog).toBeVisible();
		await expect(page).toHaveURL(/\/omniquery\/?$/);
	});
}
