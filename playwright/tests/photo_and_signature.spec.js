// A photo and a signature, taken on a phone without a signal: both show while filling, survive a reload,
// go to the server once there is a signal, and the office sees them on the response.
import { test, expect } from "../../../frappe/playwright/support/index.js";
import { withApi, createSurvey, removeSurvey } from "../support/omniquery.js";

const PROJECT_NAME = "UI Test Photo Project";
const TEMPLATE_TITLE = "UI Test Photo Survey";

const SHOTS = process.env.SHOTS;
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

let template;

test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

test.beforeAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, async (api) => {
    await createSurvey(
      api,
      { project_name: PROJECT_NAME, grantor_organization: "UI Test Grantor" },
      {
        title: TEMPLATE_TITLE,
        sections: [{ section_code: "SEC_1", section_title: "Shop visit" }],
        questions: [
          { section_code: "SEC_1", question_code: "shop", label_en: "Front of the shop", field_type: "Photo Upload", is_mandatory: 1 },
          { section_code: "SEC_1", question_code: "consent", label_en: "Owner's signature", field_type: "Digital Signature", is_mandatory: 1 },
        ],
      },
    );
    template = (await api.get_list("OmniQuery Template", ["name"], [["title", "=", TEMPLATE_TITLE]])).data[0].name;
  });
});

test.afterAll(async ({ playwright, baseURL, storageState }) => {
  await withApi({ playwright, baseURL, storageState }, (api) => removeSurvey(api, PROJECT_NAME, TEMPLATE_TITLE));
});

// What a phone's camera gives: far larger than what is sent
const cameraPicture = async (page) => {
  const base64 = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 3200, height: 2400 });
    const c = canvas.getContext("2d");
    const box = (colour, ...at) => ((c.fillStyle = colour), c.fillRect(...at));
    box("skyblue", 0, 0, 3200, 1500);
    box("tan", 0, 1500, 3200, 900);
    box("firebrick", 700, 700, 1800, 1100);
    box("saddlebrown", 1400, 1200, 400, 600);
    c.fillStyle = "white";
    c.font = "220px sans-serif";
    c.fillText("SHOP", 1300, 1000);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return { name: "shop.png", mimeType: "image/png", buffer: Buffer.from(base64, "base64") };
};

test("a photo and a signature reach the response from a phone that had no signal", async ({ page, context, playwright, baseURL, storageState }) => {
  await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));
  await page.goto(`/omniquery/${template}`);
  const takePhoto = page.getByRole("button", { name: "Take photo" });
  await expect(takePhoto).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await shot(page, "1-empty");
  await context.setOffline(true);

  const picture = await cameraPicture(page);
  const picker = page.waitForEvent("filechooser");
  await takePhoto.click();
  await (await picker).setFiles(picture);
  const photo = page.getByRole("img", { name: "Photo: Front of the shop" });
  await expect(photo).toBeVisible();
  // made smaller on the phone
  await expect.poll(() => photo.evaluate((img) => img.naturalWidth)).toBe(1600);

  const pad = page.getByRole("img", { name: /^Owner's signature: Sign here/ });
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  await page.mouse.move(box.x + 40, box.y + 80);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) await page.mouse.move(box.x + 40 + i * 9, box.y + 70 + 30 * Math.sin(i / 2));
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Clear and sign again" })).toBeVisible();
  await shot(page, "2-answered");

  await page.waitForTimeout(1500); // the draft is saved a moment after the last answer
  await page.reload();
  const signature = page.getByRole("img", { name: "Signature: Owner's signature" });
  await expect(photo).toBeVisible();
  await expect(signature).toBeVisible();
  await expect.poll(() => signature.evaluate((img) => img.naturalWidth)).toBe(1000);
  await shot(page, "3-reloaded");

  await page.getByRole("button", { name: /^Submit/ }).last().click();
  await expect(page.getByText("It is sent once you are online.")).toBeVisible();
  await shot(page, "4-saved");

  await context.setOffline(false);
  await expect(page.getByText("Synced", { exact: true })).toBeVisible({ timeout: 60000 });

  await withApi({ playwright, baseURL, storageState }, async (api) => {
    const response = async () => {
      const { data } = await api.get_list("OmniQuery Response", ["name"], [["survey_template", "=", template], ["docstatus", "=", 1]]);
      return data.length ? (await api.get_doc("OmniQuery Response", data[0].name)).data : null;
    };
    const files = async () => ((await response())?.items || []).map((item) => item.attachment_file || "");
    await expect.poll(files, { timeout: 60000 }).toEqual([expect.stringMatching(/^\/private\/files\//), expect.stringMatching(/^\/private\/files\//)]);

    const { name } = await response();
    // the surveyor can look at them again on the phone
    await page.goto("/omniquery");
    await expect(page.getByText("All synced")).toBeVisible();
    await shot(page, "7-home");
    await page.getByRole("button", { name: /^Total: 1/ }).click();
    await page.getByRole("button", { name: "View Answers" }).first().click();
    await expect(page.getByRole("img", { name: "Photo: Front of the shop" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Signature: Owner's signature" })).toBeVisible();
    if (SHOTS) await page.waitForTimeout(800); // the picture waits for the dialog to finish opening
    await shot(page, "8-filled-form");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "View Answers" }).first()).toBeFocused();

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/desk/omniquery-response/${name}`);
    await expect(page.getByRole("tab", { name: "Answers" })).toHaveAttribute("aria-selected", "true");
    for (const label of ["Front of the shop", "Owner's signature"]) {
      const shown = page.locator('[data-fieldname="pictures"]').getByRole("img", { name: label });
      await expect(shown).toBeVisible();
      await expect.poll(() => shown.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    }
    await shot(page, "5-desk");
  });
});

test("someone who cannot draw types the name, and the keyboard goes on from there", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("omniquery_lang", "en"));
  await page.goto(`/omniquery/${template}`);
  await page.getByRole("button", { name: "Type the name instead" }).press("Enter");
  const name = page.getByRole("textbox", { name: /Owner's signature/ });
  await expect(name).toBeFocused();
  await name.fill("Asha Devi");
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(name).toHaveValue("Asha Devi");
  await page.getByRole("button", { name: /^Submit/ }).last().click();
  // the photo is still missing, and its message says what to do
  await expect(page.getByText("Take or choose a photo").first()).toBeVisible();
  await shot(page, "6-typed");
});
