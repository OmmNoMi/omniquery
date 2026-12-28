// A survey saved on the device can be answered before the server sends its copy. That late answer
// used to empty the page and move focus away in the middle of typing.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import {
	withApi,
	createSurvey,
	removeSurvey,
	openProject,
	startSurvey,
	holdSchema,
} from "../support/omniquery.js";

const PROJECT = "UI Test Typing Project";
const TITLE = "UI Test Typing Survey";

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
	await withApi({ playwright, baseURL, storageState }, (api) =>
		createSurvey(
			api,
			{ project_name: PROJECT, grantor_organization: "UI Test Grantor" },
			{
				title: TITLE,
				sections: [{ section_code: "SEC_1", section_title: "Basic section" }],
				questions: [
					{
						question_code: "ui_note",
						section_code: "SEC_1",
						field_type: "Text",
						label_en: "Note",
					},
				],
			}
		)
	);
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
	await withApi({ playwright, baseURL, storageState }, (api) =>
		removeSurvey(api, PROJECT, TITLE)
	);
});

test("typing goes on through the server's late answer, and the draft comes back after a reload", async ({
	page,
}) => {
	// answers stay on this device: the test is about the page, and leaves no response on the site
	await page.route(/omniquery\.api\.sync\./, (route) => route.abort());
	await startSurvey(page, PROJECT); // saves it on the device
	await openProject(page, PROJECT);

	const answer = await holdSchema(page);
	await page.getByRole("button", { name: "Start survey" }).click();
	const note = page.locator("#qc_ui_note").locator("input[type=text], textarea").first();
	await note.click();
	await page.keyboard.type("Hand pump ");
	await answer();
	await expect(note).toBeFocused();
	await page.keyboard.type("broken");
	await expect(note).toHaveValue("Hand pump broken");
	await page.waitForTimeout(600); // the draft is saved 300 ms after typing stops

	const answerAgain = await holdSchema(page);
	await page.reload();
	await expect(note, "the draft shows before the server answers").toHaveValue("Hand pump broken");
	await answerAgain();
	await expect(note).toHaveValue("Hand pump broken");
});
