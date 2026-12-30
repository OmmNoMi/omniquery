import { describe, expect, it } from "vitest";
import { latestDraft } from "../drafts";

const templates = [
  { name: "FLOOD-2", project: "FLOOD" },
  { name: "WATER", project: "WATER" },
];
const draft = (template_name, updated_at) => ({ [template_name]: { template_name, updated_at } });

describe("the draft to resume", () => {
  it("is the project's own, not one of another project", () => {
    const drafts = { ...draft("FLOOD-2", "2026-12-01"), ...draft("WATER", "2026-12-02") };
    expect(latestDraft(drafts, templates, "FLOOD").template_name).toBe("FLOOD-2");
  });

  it("may be of a version that a newer one replaced", () => {
    expect(latestDraft(draft("FLOOD-1", "2026-12-01"), templates, "FLOOD").template_name).toBe("FLOOD-1");
  });
});
