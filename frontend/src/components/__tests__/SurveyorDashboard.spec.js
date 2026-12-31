import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import SurveyorDashboard from "../dashboard/SurveyorDashboard.vue";
import { useTranslation } from "../../composables/useTranslation.js";
import { classTargetSize } from "../../test/tapTargets";
import { db } from "../../services/db";
import { setLanguages } from "../../../test/support/languages";

describe("SurveyorDashboard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setLanguages(useTranslation(), "en");
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        message: {
          today_count: 5,
          total_count: 20,
          daily_target: 10,
        },
      }),
    });
  });

  it("renders 4 clickable KPI metric cards with proper counts", async () => {
    const wrapper = mount(SurveyorDashboard, {
      props: {
        pendingWALCount: 2,
        isOnline: true,
        userRoles: ["OmniQuery User"],
        activeDrafts: {
          "TMPL-SHG": {
            response_uid: "DRAFT-1",
            template_name: "TMPL-SHG",
            updated_at: new Date().toISOString(),
          },
        },
        drafts: [{ response_uid: "DRAFT-1" }],
        templates: [{ template_name: "TMPL-SHG", title: "SHG Study" }],
      },
    });

    // Wait for fetchServerMetrics resolution
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("5 / 10");
    });

    const nameOf = (tile) => wrapper.find(`[data-tile='${tile}']`).attributes("aria-label");
    await vi.waitFor(() => expect(nameOf("drafts")).toMatch(/^Drafts: 1,/));
    expect(nameOf("today")).toBe("Today: 5 / 10, 5 left for target");
    expect(wrapper.find("[data-tile='today'] [style]").attributes("style")).toContain("width: 50%");
    expect(nameOf("queue")).toMatch(/^Queue: 2,/);
    expect(nameOf("all")).toMatch(/^Total: 20,/);
  });

  it("emits open-filtered-forms with appropriate filter tab on KPI click", async () => {
    const wrapper = mount(SurveyorDashboard, {
      props: {
        pendingWALCount: 1,
        isOnline: true,
      },
    });

    const tiles = wrapper.findAll("[data-tile]");
    expect(tiles).toHaveLength(4);
    for (const tile of tiles) {
      // a real button, so Enter and Space work in the browser without a handler of ours
      expect(tile.element.tagName).toBe("BUTTON");
      await tile.trigger("click");
    }
    expect(wrapper.emitted("open-filtered-forms")).toEqual([["today"], ["queue"], ["drafts"], ["all"]]);
  });

  it("says when the server refused an interview, and opens it, instead of claiming all is synced", async () => {
    const wrapper = mount(SurveyorDashboard, { props: { pendingWALCount: 0, refusedCount: 1, isOnline: true } });
    const notice = wrapper.find("[data-refused]");
    expect(notice.text()).toContain("1 interview was not accepted. Its answers are still on this device.");
    expect(wrapper.text()).not.toContain("All synced");
    await notice.find("button").trigger("click");
    expect(wrapper.emitted("open-filtered-forms")).toEqual([["quarantined"]]);

    await wrapper.setProps({ refusedCount: 3 });
    expect(notice.text()).toContain("3 interviews were not accepted.");
    await wrapper.setProps({ refusedCount: 0 });
    expect(wrapper.find("[data-refused]").exists()).toBe(false);
    expect(wrapper.text()).toContain("All synced");
  });

  it("renders active in-progress draft card and resumes it", async () => {
    const draft = {
      response_uid: "DRAFT-001",
      template_name: "TMPL-SHG",
      title: "SHG Enterprise Study",
      progress_percent: 65,
      updated_at: new Date().toISOString(),
      responses: {
        respondent_name: "Sunita Devi",
        village_gp: "Rampur",
      },
    };

    const wrapper = mount(SurveyorDashboard, {
      props: {
        pendingWALCount: 0,
        isOnline: true,
        activeDrafts: {
          "TMPL-SHG": draft,
        },
        templates: [
          {
            template_name: "TMPL-SHG",
            title: "SHG Enterprise Study",
            response_title_format: "{respondent_name} - {village_gp}",
          },
        ],
      },
    });

    expect(wrapper.text()).toContain("Sunita Devi - Rampur");
    // the respondent is the title, so the survey's name under it is a fact of its own
    expect(wrapper.text()).toContain("SHG Enterprise Study");
    expect(wrapper.text()).toContain("65%");

    const buttons = wrapper.findAll("button");
    const resumeBtn = buttons.find((b) => b.text().includes("Resume"));
    expect(resumeBtn).toBeDefined();
    // Start new belongs to the survey, on its catalog card, so the page offers each action once (#18)
    expect(buttons.some((b) => b.text().includes("Start new"))).toBe(false);

    await resumeBtn.trigger("click");
    expect(wrapper.emitted("resume-draft")).toBeTruthy();
    expect(wrapper.emitted("resume-draft")[0]).toEqual(["TMPL-SHG"]);
  });

  it("names a draft with no answers yet by its survey once, not twice (#18)", () => {
    const wrapper = mount(SurveyorDashboard, {
      props: {
        isOnline: true,
        activeDrafts: { "TMPL-SHG": { response_uid: "DRAFT-2", template_name: "TMPL-SHG", updated_at: new Date().toISOString(), responses: {} } },
        templates: [{ template_name: "TMPL-SHG", title: "SHG Enterprise Study" }],
      },
    });
    expect(wrapper.find("h3").text()).toBe("SHG Enterprise Study");
    expect(wrapper.text().split("SHG Enterprise Study").length - 1).toBe(1);
  });

  describe("at 375px (#41)", () => {
    const draft = { response_uid: "DRAFT-1", template_name: "TMPL-SHG", progress_percent: 40, updated_at: new Date().toISOString() };

    async function mountSurveyorWithDraft() {
      mockKpis({ today_count: 2, total_count: 10, daily_target: 6 });
      const wrapper = mount(SurveyorDashboard, {
        props: {
          isOnline: true,
          userRoles: ["OmniQuery User"],
          activeDrafts: { "TMPL-SHG": draft },
          templates: [{ template_name: "TMPL-SHG", title: "SHG Study" }],
        },
      });
      await vi.waitFor(() => expect(wrapper.text()).toContain("2 / 6"));
      return wrapper;
    }

    const elementWithText = (wrapper, text) => wrapper.findAll("span").find((s) => s.text() === text)?.element;
    const isBefore = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    it("puts the draft's Resume above the KPI tiles, so it is above the fold", async () => {
      const wrapper = await mountSurveyorWithDraft();
      const draftCard = elementWithText(wrapper, "In-Progress Draft");
      const firstKpi = wrapper.find("[data-tile]").element;
      expect(draftCard && firstKpi, "draft card and KPI tile rendered").toBeTruthy();
      expect(isBefore(draftCard, firstKpi), "draft before the KPI tiles").toBe(true);
    });

    it("sizes Resume at 32px and gives it the row", async () => {
      const wrapper = await mountSurveyorWithDraft();
      const button = wrapper.findAll("button").find((b) => b.text() === "Resume survey");
      expect(button).toBeDefined();
      expect(classTargetSize(button.attributes("class")).height).toBeGreaterThanOrEqual(32);
      expect(button.classes()).toContain("flex-1");
    });
  });

  it("renders Manager Review Queue banner and Desk link when user has OmniQuery Manager role", async () => {
    const wrapper = mount(SurveyorDashboard, {
      props: {
        pendingWALCount: 0,
        isOnline: true,
        userRoles: ["OmniQuery Manager"],
      },
    });

    expect(wrapper.text()).toContain("Review the forms your team has submitted.");
    const deskLink = wrapper.find('a[href="/desk/omniquery"]');
    expect(deskLink.exists()).toBe(true);
    expect(wrapper.text()).not.toContain("left for target");

    // the desk is not kept offline: the link would open an error page
    await wrapper.setProps({ isOnline: false });
    expect(wrapper.find('a[href="/desk/omniquery"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("The review queue needs internet.");
  });

  it("never shows a target or Manager banner to a user without OmniQuery User or Manager role", async () => {
    // Issue #60: Guest or Desk User without OmniQuery User or Manager role
    const wrapper = mount(SurveyorDashboard, {
      props: {
        pendingWALCount: 0,
        isOnline: true,
        userRoles: ["Desk User"],
      },
    });

    await vi.waitFor(() => expect(wrapper.vm.totalCompleted).toBe(20));
    expect(wrapper.text()).not.toContain("left for target");
    expect(wrapper.text()).not.toContain("/ 10");
    expect(wrapper.find('a[href="/desk/omniquery"]').exists()).toBe(false);
  });

  it("shows the target and the remaining count on the Today tile for a surveyor with a configured target", async () => {
    mockKpis({ today_count: 2, total_count: 10, daily_target: 6 });
    const wrapper = mount(SurveyorDashboard, {
      props: { pendingWALCount: 0, isOnline: true, userRoles: ["OmniQuery User"] },
    });

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("2 / 6");
    });
    expect(wrapper.text().split("2 / 6"), "said once").toHaveLength(2);
    expect(wrapper.text()).toContain("4 left for target");
    expect(wrapper.find('a[href="/desk/omniquery"]').exists()).toBe(false);
  });

  it("shows a plain count when no target is configured (#55)", async () => {
    mockKpis({ today_count: 3, total_count: 12, daily_target: null });
    const wrapper = mount(SurveyorDashboard, {
      props: { pendingWALCount: 0, isOnline: true, userRoles: ["OmniQuery User"] },
    });

    await vi.waitFor(() => {
      expect(wrapper.find("[data-tile='today']").attributes("aria-label")).toMatch(/^Today: 3,/);
    });
    expect(wrapper.find("[data-tile='today'] [style]").exists(), "no bar without a target").toBe(false);
    expect(wrapper.text()).not.toContain("left for target");
  });

  it("puts the count where Hindi word order wants it, not glued in front", async () => {
    setLanguages(useTranslation(), "hi");
    mockKpis({ today_count: 2, total_count: 10, daily_target: 6 });
    const wrapper = mount(SurveyorDashboard, {
      props: { pendingWALCount: 0, isOnline: true, userRoles: ["OmniQuery User"] },
    });

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("लक्ष्य के लिए 4 शेष");
    });
  });

  it("tells an unassigned user to ask their supervisor, and still shows their unsynced queue (#57)", async () => {
    const wrapper = mount(SurveyorDashboard, {
      props: { isUnassigned: true, pendingWALCount: 3, isOnline: true, userRoles: ["OmniQuery User"] },
    });
    const card = wrapper.find("[role='status']");
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain("You are not assigned to a project yet. Ask your supervisor.");
    expect(card.find("svg").attributes("aria-hidden")).toBe("true");
    await vi.waitFor(() => expect(wrapper.text()).toContain("5"));
    expect(wrapper.text()).toContain("3");
    expect(wrapper.text()).not.toContain("5 / 10"); // no daily target for someone in no project
  });

  it("does not take an empty survey list for being unassigned (#57)", () => {
    const wrapper = mount(SurveyorDashboard, { props: { templates: [], isOnline: true } });
    expect(wrapper.text()).not.toContain("not assigned to a project");
  });

  it("welcomes the surveyor by full name, not by the start of their email (#51)", () => {
    const original = window.frappe;
    window.frappe = { ...original, user: "oq.surveyor.test@example.com", user_fullname: "OQ Test Surveyor" };
    try {
      const wrapper = mount(SurveyorDashboard, { props: { pendingWALCount: 0, isOnline: true } });
      expect(wrapper.find("h2").text()).toBe("Welcome, OQ Test Surveyor");
    } finally {
      window.frappe = original;
    }
  });

  describe("counts for the selected project (#15)", () => {
    const templates = [{ name: "T-OTHER", template_name: "T-OTHER", title: "Other Survey", project: "PROJ-OTHER" }];
    const now = new Date().toISOString();
    const submitted = (uid) => ({ response_uid: uid, template_name: "T-OTHER", status: "Submitted", created_at: now, updated_at: now });
    const draft = { response_uid: "DRAFT-OTHER", template_name: "T-OTHER", title: "Other Survey", updated_at: now, responses: {} };
    const mountFor = (selectedProject) =>
      mount(SurveyorDashboard, {
        props: { isOnline: false, userRoles: ["OmniQuery User"], templates, selectedProject, activeDrafts: { "T-OTHER": draft } },
      });

    beforeEach(async () => {
      await db.responses.clear();
      await db.responses.bulkPut([submitted("R1"), submitted("R2")]);
    });

    it("counts another project's submissions and draft under that project", async () => {
      const wrapper = mountFor("PROJ-OTHER");
      await vi.waitFor(() => expect(wrapper.vm.totalCompleted).toBe(2));
      expect(wrapper.findAll("button").some((b) => b.text().includes("Resume"))).toBe(true);
    });

    it("counts none of them for a project with no templates of its own", async () => {
      const wrapper = mountFor("PROJ-EMPTY");
      await flushPromises();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(wrapper.vm.totalCompleted).toBe(0);
      expect(wrapper.findAll("button").some((b) => b.text().includes("Resume"))).toBe(false);
    });
  });
});

function mockKpis(message) {
  globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ message }) });
}
