import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadCsv, recordsCsv } from "../recordExport";
import { matchesFilter, recordStatus } from "../recordStatus";

const now = new Date().toISOString();
const LONG_AGO = "2020-01-01T00:00:00.000Z";
const RECORDS = {
  draft: { status: "Draft", updated_at: now },
  queued: { status: "Submitted", is_in_queue: true, updated_at: now },
  unsent: { status: "Submitted", synced: false, updated_at: LONG_AGO },
  refused: { status: "Submitted", is_in_queue: true, is_quarantined: true, updated_at: now },
  refusedInQueue: { status: "Submitted", is_in_queue: true, wal_status: "quarantined", updated_at: LONG_AGO },
  sent: { status: "Submitted", synced: true, updated_at: now },
  sentLongAgo: { status: "Submitted", synced: true, updated_at: LONG_AGO },
};
const under = (filter) => Object.keys(RECORDS).filter((name) => matchesFilter(RECORDS[name], filter));

describe("the state of a record", () => {
  it("is exactly one of four", () => {
    expect(Object.fromEntries(Object.entries(RECORDS).map(([name, r]) => [name, recordStatus(r)]))).toEqual({
      draft: "drafts",
      queued: "queue",
      unsent: "queue",
      refused: "quarantined",
      refusedInQueue: "quarantined",
      sent: "synced",
      sentLongAgo: "synced",
    });
  });

  it("decides which filter lists it", () => {
    expect(under("all")).toEqual(Object.keys(RECORDS));
    expect(under("queue")).toEqual(["queued", "unsent"]);
    expect(under("quarantined")).toEqual(["refused", "refusedInQueue"]);
    // submitted today: a draft is not submitted
    expect(under("today")).toEqual(["queued", "refused", "sent"]);
  });
});

describe("the CSV", () => {
  afterEach(() => vi.restoreAllMocks());

  it("does not let an answer run as a formula", () => {
    const csv = recordsCsv([{ response_uid: "R1", respondentName: "=HYPERLINK(1)", responses: {} }]);
    expect(csv).toContain("'=HYPERLINK(1)");
  });

  it("is saved whole, # and Hindi included", async () => {
    let blob, href;
    globalThis.URL.createObjectURL = vi.fn((b) => ((blob = b), "blob:saved"));
    globalThis.URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      href = this.href;
    });
    downloadCsv([{ response_uid: "R1", respondentName: "सीता", responses: { address: "House #7, Mandi" } }]);
    expect(href, "a data: address ends at the first #").toBe("blob:saved");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)], "tells Excel the text is UTF-8").toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("House #7, Mandi");
    expect(text).toContain("सीता");
  });
});
