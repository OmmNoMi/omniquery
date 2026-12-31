// An interview the server already holds under someone else's sign-in: the surveyor is told while filling
// it, the last page gives the reason, and Send again sends it once the server will take it. And one the
// server broke on, which is not refused: it waits on the device and goes by itself.
import { randomUUID } from "node:crypto";
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Refused Project";
const TEMPLATE_TITLE = "UI Test Refused Survey";
const SURVEYOR = "ui-refused-surveyor@example.com";
const password = randomUUID();
const REASON = "This interview was started under another sign-in";

let template;

const removeSurveyor = async (api) => {
  const { data: surveyors } = await api.get_list("OmniQuery Surveyor", ["name"], [["user", "=", SURVEYOR]]);
  for (const s of surveyors) {
    // a refusal that was never sent again leaves an audit log that links to the surveyor
    const { data: logs } = await api.get_list("OmniQuery Sync Audit Log", ["name"], [["surveyor", "=", s.name]]);
    for (const log of logs) await api.remove_doc("OmniQuery Sync Audit Log", log.name);
    await api.remove_doc("OmniQuery Surveyor", s.name);
  }
  await api.remove_doc("User", SURVEYOR, true);
};

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    await createSurvey(
      api,
      { project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" },
      {
        title: TEMPLATE_TITLE,
        is_public_citizen_link: 1,
        sections: [{ section_code: "SEC_1", section_title: "Visit" }],
        questions: [{ section_code: "SEC_1", question_code: "remarks", label_en: "Remarks", field_type: "Text", is_mandatory: 0 }],
      },
    );
    template = (await api.get_list("OmniQuery Template", ["name"], [["title", "=", TEMPLATE_TITLE]])).data[0].name;
    await removeSurveyor(api);
    await api.insert_doc("User", { email: SURVEYOR, first_name: "Refused", send_welcome_email: 0, new_password: password, roles: [{ role: "OmniQuery User" }] });
  });
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    await removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE);
    await removeSurveyor(api);
  });
});

test("the surveyor sees the refusal while filling and at the end, and sends it again", async ({ browser, playwright, baseURL, storageState }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, viewport: { width: 375, height: 812 } });
  try {
    const login = await context.request.post("/api/method/login", { form: { usr: SURVEYOR, pwd: password } });
    expect(login.ok()).toBe(true);
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));

    // someone else's save of the same draft reaches the server just before the surveyor's first one
    let key;
    await page.route(/omniquery\.api\.sync\.sync_draft/, async (route) => {
      if (!key) {
        const body = route.request().postDataJSON();
        const draft = typeof body.draft === "string" ? JSON.parse(body.draft) : body.draft;
        key = draft.idempotency_key;
        await withApi({ playwright, baseURL, storageState }, (api) => api.call("omniquery.api.sync.sync_draft", { draft }));
      }
      await route.continue();
    });

    await page.goto(`/omniquery/${template}`);
    await page.getByRole("textbox", { name: /Remarks/ }).fill("Shop was open");
    const alert = page.locator("main").getByRole("alert");
    await expect(alert).toContainText("The server is not accepting this interview");
    await expect(alert).toContainText(REASON);

    await page.getByRole("button", { name: /^Submit/ }).last().click();
    await expect(page.getByRole("heading", { name: "Interview not accepted" })).toBeVisible();
    await expect(alert).toContainText(REASON);
    await expect(page.getByText("Queued", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

    const again = page.getByRole("button", { name: "Send again" });
    await again.click();
    await expect(page.getByText("The server refused this interview again.")).toBeVisible();
    await expect(again).toBeEnabled();

    await withApi({ playwright, baseURL, storageState }, async (api) => {
      const { data } = await api.get_list("OmniQuery Response", ["name", "owner"], [["idempotency_key", "=", key]]);
      expect(data.map((r) => r.owner)).not.toContain(SURVEYOR);
      const { data: logs } = await api.get_list("OmniQuery Field Error Log", ["name", "surveyor"], [["question_code", "=", key]]);
      expect(logs.map((l) => l.surveyor)).toEqual([SURVEYOR]);
      for (const l of logs) await api.remove_doc("OmniQuery Field Error Log", l.name);
      for (const r of data) await api.remove_doc("OmniQuery Response", r.name);
    });
    await again.click();
    await expect(page.getByRole("heading", { name: "Survey submitted" })).toBeVisible();
    await expect(page.getByText("Synced", { exact: true })).toBeVisible();
    await expect(alert).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("a server that breaks refuses nothing: the interview waits and is sent", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, viewport: { width: 375, height: 812 } });
  try {
    const login = await context.request.post("/api/method/login", { form: { usr: SURVEYOR, pwd: password } });
    expect(login.ok()).toBe(true);
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));

    let broken = true;
    await page.route(/omniquery\.api\.sync\.batch_push/, async (route) => {
      if (!broken) return route.continue();
      const sent = route.request().postDataJSON().submissions;
      const submissions = typeof sent === "string" ? JSON.parse(sent) : sent;
      await route.fulfill({ json: { message: { results: submissions.map((s) => ({ idempotency_key: s.idempotency_key, status: "SERVER_ERROR" })) } } });
    });

    await page.goto(`/omniquery/${template}`);
    await page.getByRole("textbox", { name: /Remarks/ }).fill("Shop was open");
    await page.getByRole("button", { name: /^Submit/ }).last().click();
    await expect(page.getByRole("heading", { name: "Saved on this device" })).toBeVisible();
    await expect(page.getByText("We will send it when the server is ready.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Interview not accepted" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    broken = false;
    // nobody presses anything: the queue's own pass sends it, after the 30 second back off
    await expect(page.getByRole("heading", { name: "Survey submitted" })).toBeVisible({ timeout: 60000 });
    await expect(page.getByText("Synced", { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("a surveyor taken off the project is told why, and sends the interview once added back", async ({ browser, playwright, baseURL, storageState }) => {
  const project = "UI Test Removed Project";
  const title = "UI Test Removed Survey";
  const asAdmin = (fn) => withApi({ playwright, baseURL, storageState }, fn);
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, viewport: { width: 375, height: 812 } });
  try {
    let survey, projectId;
    const setMembers = (members) => asAdmin((api) => api.call("frappe.client.set_value", { doctype: "OmniQuery Project", name: projectId, fieldname: { members } }));
    await asAdmin(async (api) => {
      const doc = await createSurvey(
        api,
        { project_name: project, grantor_organization: "UI Test Grantor", members: [{ user: SURVEYOR, project_role: "Project User" }] },
        {
          title,
          sections: [{ section_code: "SEC_1", section_title: "Visit" }],
          questions: [{ section_code: "SEC_1", question_code: "remarks", label_en: "Remarks", field_type: "Text", is_mandatory: 0 }],
        },
      );
      projectId = doc.name;
      survey = (await api.get_list("OmniQuery Template", ["name"], [["title", "=", title]])).data[0].name;
    });
    const login = await context.request.post("/api/method/login", { form: { usr: SURVEYOR, pwd: password } });
    expect(login.ok()).toBe(true);
    const page = await context.newPage();
    await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));
    await page.goto(`/omniquery/${survey}`);
    const remarks = page.getByRole("textbox", { name: /Remarks/ });
    await expect(remarks).toBeVisible();

    await setMembers([]);
    await remarks.fill("Shop was open");
    const alert = page.locator("main").getByRole("alert");
    await expect(alert).toContainText("You do not have access to this survey now");
    await page.getByRole("button", { name: /^Submit/ }).last().click();
    await expect(page.getByRole("heading", { name: "Interview not accepted" })).toBeVisible();
    await expect(alert).toContainText("Your answers are kept on this device. Ask your manager for help.");
    await expect(page.getByText(/Permission denied/)).toHaveCount(0);

    // the home page still says so after a reload, and leads to the interview and its reason
    await page.getByRole("button", { name: "All surveys" }).click();
    await page.reload();
    const notice = page.locator("[data-refused]");
    await expect(notice).toContainText("1 interview was not accepted");
    if (process.env.SHOT_REMOVED) await page.screenshot({ path: process.env.SHOT_REMOVED });
    await notice.getByRole("button", { name: "See why" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("You do not have access to this survey now");

    await setMembers([{ user: SURVEYOR, project_role: "Project User" }]);
    await dialog.getByRole("button", { name: "Retry Sync" }).click();
    await expect(dialog.getByRole("button", { name: "Retry Sync" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(notice).toHaveCount(0);
    const synced = async () =>
      asAdmin(async (api) => (await api.get_list("OmniQuery Response", ["name"], [["survey_template", "=", survey], ["docstatus", "=", 1]])).data.length);
    await expect.poll(synced).toBe(1);
  } finally {
    await context.close();
    await asAdmin((api) => removeSurvey(api, project, title));
  }
});
