import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// The Response form's script, run with the few parts of Frappe desk it uses
const source = fs.readFileSync(path.resolve(__dirname, "../../../omniquery/omniquery/doctype/omniquery_response/omniquery_response.js"), "utf-8");
const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let handlers;
function openForm(doc) {
  const descriptions = {};
  const field = (name) => ({
    $wrapper: { find: () => ({ on: vi.fn() }) },
    set_description: (html) => (descriptions[name] = html),
  });
  const frm = { doc: { name: "OQS-1", gps_status: "Not captured", ...doc }, get_field: field };
  handlers.refresh(frm);
  const page = document.createElement("div");
  page.innerHTML = Object.values(descriptions).join("");
  return page;
}

describe("the Response form's audio player and location", () => {
  beforeEach(() => {
    const frappe = { ui: { form: { on: (doctype, events) => (handlers = events) } }, utils: { escape_html: escapeHtml } };
    new Function("frappe", "__", source)(frappe, (text) => text);
  });

  it("plays a recording stored on this site", () => {
    const page = openForm({ audio_recording: "/private/files/interview_1.webm" });
    expect(page.querySelector("audio source").getAttribute("src")).toBe("/private/files/interview_1.webm");
  });

  it("keeps the file's address as text, never as markup", () => {
    const page = openForm({ audio_recording: '/files/a.webm"><img src=x onerror=alert(1)>' });
    expect(page.querySelector("img")).toBeNull();
  });

  it("loads no recording from another address by itself", () => {
    for (const url of ["https://example.com/a.webm", "//example.com/a.webm", "/api/method/logout", "javascript:alert(1)"]) {
      expect(openForm({ audio_recording: url }).querySelector("audio"), url).toBeNull();
    }
  });

  it("sends the location to no other site until someone opens the map", () => {
    const page = openForm({ gps_status: "Captured", gps_latitude: 26.9124, gps_longitude: 75.7873, gps_accuracy: 8 });
    expect(page.querySelector("iframe, img, script, link")).toBeNull();
    const link = page.querySelector("a");
    expect(link.href).toBe("https://www.openstreetmap.org/?mlat=26.9124&mlon=75.7873#map=17/26.9124/75.7873");
    expect(link.rel).toBe("noopener noreferrer");
    expect(link.target).toBe("_blank");
  });

  it("offers no map without a fix", () => {
    expect(openForm({ gps_latitude: 0, gps_longitude: 0 }).querySelector("a")).toBeNull();
  });
});
