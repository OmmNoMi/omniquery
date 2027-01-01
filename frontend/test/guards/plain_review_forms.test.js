import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// The forms a manager opens to read and review an interview. They need no training, so a label says what the
// person sees, never how the app stores it. Logs for administrators are not in this list.
const FORMS = ["omniquery_response", "omniquery_response_item", "omniquery_supervisor_audit"];
const TECHNICAL = /idempot|uuid|telemetr|normali[sz]ed|immutable|payload|centroid|snapshot|outlier|variance|json|sync|server|metadata/i;
const TECHNICAL_TAB = "technical_tab";

const fieldsOf = (form) => {
  const file = path.resolve(__dirname, `../../../omniquery/omniquery/doctype/${form}/${form}.json`);
  const doctype = JSON.parse(fs.readFileSync(file, "utf-8"));
  return doctype.field_order.map((name) => doctype.fields.find((field) => field.fieldname === name));
};

describe("the forms for reviewing an interview", () => {
  it.each(FORMS)("%s has no technical word in its labels and descriptions", (form) => {
    const technical = fieldsOf(form)
      .flatMap((field) => [field.label, field.description])
      .filter((text) => TECHNICAL.test(text || ""));
    expect(technical).toEqual([]);
  });

  it("opens on the answers and keeps what the app needs for itself on the last tab", () => {
    const tabs = [];
    for (const field of fieldsOf("omniquery_response")) {
      if (field.fieldtype === "Tab Break") tabs.push({ name: field.fieldname, label: field.label, fields: [] });
      else {
        expect(tabs.length, `${field.fieldname} comes before the first tab`).toBeGreaterThan(0);
        tabs.at(-1).fields.push(field.fieldname);
      }
    }
    expect(tabs[0].label).toBe("Answers");
    expect(tabs[0].fields).toEqual(expect.arrayContaining(["respondent", "surveyor", "survey_status", "items", "pictures"]));
    expect(tabs.at(-1).name).toBe(TECHNICAL_TAB);
    expect(tabs.at(-1).fields).toEqual(expect.arrayContaining(["idempotency_key", "response_payload"]));
  });
});
