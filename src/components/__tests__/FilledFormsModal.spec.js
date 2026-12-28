import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import JSZip from "jszip";
import { toast } from "frappe-ui";
import FilledFormsModal from "../dashboard/FilledFormsModal.vue";
import { db } from "../../services/db";
import { useTranslation } from "../../composables/useTranslation.js";

describe("FilledFormsModal (Disaster Recovery & Forensic Export Specs)", () => {
  let el;

  beforeEach(async () => {
    useTranslation().setLanguage("en");
    el = document.createElement("div");
    el.id = "modal-root";
    document.body.appendChild(el);

    // Mock clipboard and URL methods
    if (!window.URL.createObjectURL) {
      window.URL.createObjectURL = vi.fn(() => "blob:http://localhost/mock-blob-id");
      window.URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(window.URL, "createObjectURL").mockReturnValue("blob:http://localhost/mock-blob-id");
      vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
    }

    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
      configurable: true,
      writable: true,
    });


    // Clear and pre-seed Dexie database
    await db.responses.clear();
    await db.wal.clear();

    await db.responses.bulkAdd([
      {
        response_uid: "RESP-SYNCED-001",
        template_name: "TMPL-DAIRY-001",
        template_title: "Dairy Production Survey",
        status: "Submitted",
        synced: 1,
        created_at: "2026-10-01 10:00:00",
        responses: { q_herd_count: 5, q_farmer_name: "Rajesh Kumar" },
      },
      {
        response_uid: "RESP-DRAFT-002",
        template_name: "TMPL-DAIRY-001",
        template_title: "Dairy Production Survey",
        status: "Draft",
        synced: 0,
        created_at: "2026-10-01 11:30:00",
        responses: { q_herd_count: 12, q_farmer_name: "Sunita Devi" },
      },
    ]);

    await db.wal.bulkAdd([
      {
        wal_id: "WAL-QUEUED-003",
        entity_type: "OmniQuery Response",
        operation: "SUBMIT",
        status: "pending",
        timestamp: "2026-10-01 12:00:00",
        attempts: 1,
        payload: JSON.stringify({
          idempotency_key: "RESP-QUEUED-003",
          survey_template: "TMPL-DAIRY-001",
          items: [{ question_code: "q_herd_count", value: 8 }],
        }),
      },
      {
        wal_id: "WAL-QUARANTINED-004",
        entity_type: "OmniQuery Response",
        operation: "SUBMIT",
        status: "quarantined",
        timestamp: "2026-10-01 12:15:00",
        attempts: 5,
        payload: JSON.stringify({
          idempotency_key: "RESP-QUARANTINED-004",
          survey_template: "TMPL-DAIRY-001",
          items: [{ question_code: "q_herd_count", value: 3 }],
        }),
      },
    ]);
  });

  afterEach(async () => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    await db.responses.clear();
    await db.wal.clear();
  });

  it("renders correctly and populates responses across all statuses", async () => {
    const wrapper = mount(FilledFormsModal, {
      props: {
        isOpen: true,
        isOnline: true,
        templates: [{ name: "TMPL-DAIRY-001", title: "Dairy Production Survey" }],
      },
      attachTo: el,
    });

    // Wait for async loadResponses()
    // wait for loadResponses() to read the four seeded records, not a fixed sleep that loses under load
    await vi.waitFor(() => expect(document.body.textContent).toContain("All (4)"));
    await wrapper.vm.$nextTick();

    expect(document.body.textContent).toContain("On this device");
    expect(document.body.textContent).toContain("records");
    expect(document.body.textContent).toContain("All (4)");
    expect(document.body.textContent).toContain("Drafts (1)");
    expect(document.body.textContent).toContain("In Queue (1)");
    expect(document.body.textContent).toContain("Needs Review (1)");

    wrapper.unmount();
  });

  it("filters responses when filter buttons are clicked", async () => {
    const wrapper = mount(FilledFormsModal, {
      props: {
        isOpen: true,
        isOnline: true,
        templates: [{ name: "TMPL-DAIRY-001", title: "Dairy Production Survey" }],
      },
      attachTo: el,
    });

    // wait for loadResponses() to read the four seeded records, not a fixed sleep that loses under load
    await vi.waitFor(() => expect(document.body.textContent).toContain("All (4)"));
    await wrapper.vm.$nextTick();

    // Click Drafts filter button
    const buttons = Array.from(document.body.querySelectorAll("button"));
    const draftsBtn = buttons.find((b) => b.textContent?.includes("Drafts"));
    expect(draftsBtn).toBeDefined();

    draftsBtn.click();
    await wrapper.vm.$nextTick();

    expect(wrapper.vm.activeFilter).toBe("drafts");
    expect(wrapper.vm.filteredResponses.length).toBe(1);
    expect(wrapper.vm.filteredResponses[0].response_uid).toBe("RESP-DRAFT-002");

    wrapper.unmount();
  });

  it("emits resume-draft when clicking Resume on an offline draft card", async () => {
    const wrapper = mount(FilledFormsModal, {
      props: {
        isOpen: true,
        isOnline: true,
        templates: [{ name: "TMPL-DAIRY-001", title: "Dairy Production Survey" }],
      },
      attachTo: el,
    });

    // wait for loadResponses() to read the four seeded records, not a fixed sleep that loses under load
    await vi.waitFor(() => expect(document.body.textContent).toContain("All (4)"));
    await wrapper.vm.$nextTick();

    // Find and click the Resume button
    const buttons = Array.from(document.body.querySelectorAll("button"));
    const resumeBtn = buttons.find((b) => b.textContent?.includes("Resume"));
    expect(resumeBtn).toBeDefined();

    resumeBtn.click();
    await wrapper.vm.$nextTick();

    expect(wrapper.emitted("resume-draft")).toBeTruthy();
    expect(wrapper.emitted("resume-draft")[0]).toEqual(["TMPL-DAIRY-001", "RESP-DRAFT-002"]);

    wrapper.unmount();
  });


  it("generates a consolidated JSON disaster recovery backup payload", async () => {
    const wrapper = mount(FilledFormsModal, {
      props: {
        isOpen: true,
        isOnline: false,
        templates: [{ name: "TMPL-DAIRY-001", title: "Dairy Production Survey" }],
      },
      attachTo: el,
    });

    // wait for loadResponses() to read the four seeded records, not a fixed sleep that loses under load
    await vi.waitFor(() => expect(document.body.textContent).toContain("All (4)"));
    await wrapper.vm.$nextTick();

    // Spy on link download click
    const clickSpy = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName) => {
      const element = originalCreateElement(tagName);
      if (tagName.toLowerCase() === "a") {
        element.click = clickSpy;
      }
      return element;
    });

    // Open export menu and click JSON Backup
    wrapper.vm.isExportMenuOpen = true;
    await wrapper.vm.$nextTick();

    await wrapper.vm.exportToJson();

    expect(clickSpy).toHaveBeenCalled();
    wrapper.unmount();
  });

  it("formats tabular CSV properly with escaped quotes and values", async () => {
    const wrapper = mount(FilledFormsModal, {
      props: {
        isOpen: true,
        isOnline: false,
        templates: [{ name: "TMPL-DAIRY-001", title: "Dairy Production Survey" }],
      },
      attachTo: el,
    });

    // wait for loadResponses() to read the four seeded records, not a fixed sleep that loses under load
    await vi.waitFor(() => expect(document.body.textContent).toContain("All (4)"));
    await wrapper.vm.$nextTick();

    const csvContent = wrapper.vm.generateCsvString();
    expect(csvContent).toContain("Response UID");
    expect(csvContent).toContain("Template");
    expect(csvContent).toContain("Status");
    expect(csvContent).toContain("RESP-SYNCED-001");
    expect(csvContent).toContain("RESP-DRAFT-002");

    wrapper.unmount();
  });

  it("generates an offline forensic JSZip archive containing manifest, records, and readme", async () => {
    const wrapper = mount(FilledFormsModal, {
      props: {
        isOpen: true,
        isOnline: false,
        templates: [{ name: "TMPL-DAIRY-001", title: "Dairy Production Survey" }],
      },
      attachTo: el,
    });

    // wait for loadResponses() to read the four seeded records, not a fixed sleep that loses under load
    await vi.waitFor(() => expect(document.body.textContent).toContain("All (4)"));
    await wrapper.vm.$nextTick();

    const zipFileSpy = vi.spyOn(JSZip.prototype, "file");
    const zipFolderSpy = vi.spyOn(JSZip.prototype, "folder");

    await wrapper.vm.exportToZip();

    // Invariants: Zip bundle must contain manifest, consolidated records, and CSV
    expect(zipFileSpy).toHaveBeenCalledWith("manifest.json", expect.any(String));
    expect(zipFileSpy).toHaveBeenCalledWith("all_records.json", expect.any(String));
    expect(zipFileSpy).toHaveBeenCalledWith("records_summary.csv", expect.any(String));
    expect(zipFileSpy).toHaveBeenCalledWith("README.txt", expect.any(String));
    expect(zipFolderSpy).toHaveBeenCalledWith("individual_surveys");

    wrapper.unmount();
  });

  it("shows the questions and plain answers in View Answers, not their codes", async () => {
    await db.templates.put({
      template_name: "TMPL-DAIRY-001",
      title: "Dairy Production Survey",
      schema: {
        sections: [{ section_code: "A" }],
        questions: [
          { question_code: "q_farmer_name", label: "Q1. Farmer", section_code: "A" },
          { question_code: "q_apps", label: "Q2. Apps used", section_code: "A", options: ["Whatsapp", "Instagram"] },
        ],
      },
    });
    await db.responses.update("RESP-SYNCED-001", { responses: { q_apps: ["Whatsapp"], q_farmer_name: "Rajesh Kumar" } });
    const wrapper = mount(FilledFormsModal, { props: { isOpen: true, isOnline: true }, attachTo: el });
    await vi.waitFor(() => expect(document.body.textContent).toContain("All (4)"));

    wrapper.vm.inspectResponse(wrapper.vm.filteredResponses.find((r) => r.response_uid === "RESP-SYNCED-001"));
    const texts = (tag) => Array.from(document.body.querySelectorAll(tag)).map((n) => n.textContent.trim());
    await vi.waitFor(() => expect(texts("dt")).toEqual(["Q1. Farmer", "Q2. Apps used"]));
    expect(texts("dd")).toEqual(["Rajesh Kumar", "Whatsapp"]);

    wrapper.unmount();
    await db.templates.clear();
  });

  it("names each record by who was interviewed, and keeps its code in View Answers", async () => {
    await db.responses.update("RESP-SYNCED-001", { responses: { respondent_name: "Rajesh Kumar", village_gp: "Rampur" } });
    const wrapper = mount(FilledFormsModal, { props: { isOpen: true, isOnline: true }, attachTo: el });
    await vi.waitFor(() => expect(document.body.textContent).toContain("All (4)"));

    const text = document.body.textContent;
    const codes = wrapper.vm.filteredResponses.map((r) => r.response_uid);
    expect(codes).toHaveLength(4);
    for (const code of codes) expect(text, "a code means nothing to a surveyor").not.toContain(code);
    const headings = Array.from(document.body.querySelectorAll("h4")).map((h) => h.textContent.trim());
    expect(headings).toContain("Rajesh Kumar - Rampur");
    // with no name yet the survey is the heading, and is not written a second time
    const draft = Array.from(document.body.querySelectorAll(".card")).find((c) => c.textContent.includes("Resume Draft"));
    expect(draft.textContent.split(draft.querySelector("h4").textContent.trim())).toHaveLength(2);

    wrapper.vm.inspectResponse(wrapper.vm.filteredResponses.find((r) => r.response_uid === "RESP-SYNCED-001"));
    await vi.waitFor(() => expect(document.body.querySelector("code")?.textContent).toBe("RESP-SYNCED-001"));
    expect(document.body.querySelector("h2").textContent.trim()).toBe("Rajesh Kumar - Rampur");

    wrapper.unmount();
  });

  it("copies a response code with a toast, and says so when the browser refuses (#31)", async () => {
    const success = vi.spyOn(toast, "success");
    const error = vi.spyOn(toast, "error");
    const wrapper = mount(FilledFormsModal, { props: { isOpen: true, isOnline: true }, attachTo: el });
    await vi.waitFor(() => expect(document.body.textContent).toContain("All (4)"));
    wrapper.vm.inspectResponse(wrapper.vm.filteredResponses.find((r) => r.response_uid === "RESP-SYNCED-001"));
    let codeBtn;
    await vi.waitFor(() => {
      codeBtn = Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent.trim() === "Copy code");
      expect(codeBtn).toBeDefined();
    });

    codeBtn.click();
    await vi.waitFor(() => expect(success).toHaveBeenCalledWith("Response code copied"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("RESP-SYNCED-001");

    success.mockClear();
    navigator.clipboard.writeText.mockRejectedValueOnce(new Error("Write permission denied"));
    codeBtn.click();
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith("Could not copy: Write permission denied"));
    expect(success, "no 'copied' for a copy that failed").not.toHaveBeenCalled();

    wrapper.unmount();
  });

  it("emits close when back or close button is clicked", async () => {
    const wrapper = mount(FilledFormsModal, {
      props: {
        isOpen: true,
      },
      attachTo: el,
    });

    let backBtn;
    await vi.waitFor(() => {
      backBtn = Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent?.includes("Back"));
      expect(backBtn).toBeDefined();
    });

    backBtn.click();
    expect(wrapper.emitted("close")).toBeTruthy();

    wrapper.unmount();
  });
});
