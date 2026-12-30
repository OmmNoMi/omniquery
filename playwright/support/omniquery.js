// What the OmniQuery specs share: a project with one submitted survey, made and removed as the test
// user through Frappe's own Playwright Api, and the steps that open it in /omniquery.
import { Api } from "../../../frappe/playwright/support/api.js";
import { expect } from "../../../frappe/playwright/support/index.js";

// Runs fn with an Api signed in as the test user, for beforeAll/afterAll, which have no page
export async function withApi({ playwright, baseURL, storageState }, fn) {
  const request = await playwright.request.newContext({ baseURL, storageState });
  try {
    return await fn(new Api(request));
  } finally {
    await request.dispose();
  }
}

// project: the OmniQuery Project's fields; template: the OmniQuery Template's, with its sections
// and questions. The template is submitted, so the project page lists it.
export async function createSurvey(api, project, template) {
  await removeSurvey(api, project.project_name, template.title);
  const projectDoc = await api.insert_doc("OmniQuery Project", { status: "Active", ...project });
  const templateDoc = await api.insert_doc("OmniQuery Template", { version: 1, ...template, project: projectDoc.name });
  await api.call("frappe.client.submit", { doc: templateDoc });
  return projectDoc;
}

export async function removeSurvey(api, projectName, templateTitle) {
  const { data: templates } = await api.get_list("OmniQuery Template", ["name", "docstatus", "creation"], [["title", "=", templateTitle]]);
  // a version links to the one before it, so the newest goes first
  for (const t of templates.sort((a, b) => (a.creation < b.creation ? 1 : -1))) {
    // answers typed in a spec sync as draft responses, and a linked template cannot be deleted
    const { data: responses } = await api.get_list("OmniQuery Response", ["name", "docstatus"], [["survey_template", "=", t.name]]);
    for (const r of responses) {
      if (r.docstatus === 1) await api.call("frappe.client.cancel", { doctype: "OmniQuery Response", name: r.name });
      // a submitted interview has an audit log that links to it
      const { data: logs } = await api.get_list("OmniQuery Sync Audit Log", ["name"], [["survey_response", "=", r.name]]);
      for (const log of logs) await api.remove_doc("OmniQuery Sync Audit Log", log.name);
      await api.remove_doc("OmniQuery Response", r.name);
    }
    if (t.docstatus === 1) await api.call("frappe.client.cancel", { doctype: "OmniQuery Template", name: t.name });
    await api.remove_doc("OmniQuery Template", t.name);
  }
  const { data: projects } = await api.get_list("OmniQuery Project", ["name"], [["project_name", "=", projectName]]);
  for (const p of projects) await api.remove_doc("OmniQuery Project", p.name);
}

// Opens the project's page from the dashboard, in English
export async function openProject(page, projectName) {
  await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));
  await page.goto("/omniquery");
  // the page opens on the first project; any other is picked from the menu
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toBeVisible();
  if (!(await title.innerText()).includes(projectName)) {
    await page.getByRole("button", { name: "Change project" }).click();
    await page.getByRole("menuitem", { name: projectName }).click();
    await expect(title).toContainText(projectName);
  }
  await page.getByRole("button", { name: /Project details/ }).click();
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();
}

// Opens the project's only survey at its first section
export async function startSurvey(page, projectName) {
  await openProject(page, projectName);
  await page.getByRole("button", { name: "Start survey" }).click();
  await expect(page.locator("#section_heading")).toBeVisible();
}

// Holds the server's copy of a survey, as a slow connection does. The function it returns lets the
// answer through and resolves once the page has had time to act on it.
export async function holdSchema(page) {
	const url = /omniquery\.api\.survey\.get_schema/;
	let answer;
	const held = new Promise((resolve) => (answer = resolve));
	await page.route(url, async (route) => {
		await held;
		await route.continue();
	});
	const answered = page.waitForResponse(url);
	return async () => {
		answer();
		await (await answered).finished();
		await page.waitForTimeout(1000); // the page should not change, so there is nothing to wait for
		await page.unroute(url);
	};
}
