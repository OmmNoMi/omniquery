import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import ProjectHeaderCard from "../dashboard/ProjectHeaderCard.vue";
import { useTranslation } from "../../composables/useTranslation";
import { setLanguages } from "../../../test/support/languages";

describe("ProjectHeaderCard", () => {
  // the app starts in Hindi; these tests read English labels unless they set a language
  beforeEach(() => {
    localStorage.removeItem("omniquery_selected_project");
    setLanguages(useTranslation(), "en");
  });
  afterEach(() => (document.body.innerHTML = ""));

  const TWO_PROJECTS = [
    { project: "PROJ-A", project_name: "Dairy Project", template_name: "T1" },
    { project: "PROJ-B", project_name: "Solar Energy Survey", template_name: "T2" },
  ];
  const menuItems = () => [...document.body.querySelectorAll("[role='menuitem']")];

  // the menu as a keyboard user opens it; the parent stores the choice, as App does with v-model
  async function openMenu(templates, selectedProject = "ALL") {
    let wrapper = null;
    wrapper = mount(ProjectHeaderCard, {
      props: { templates, selectedProject, "onUpdate:selectedProject": (id) => wrapper?.setProps({ selectedProject: id }) },
      attachTo: document.body,
    });
    const button = wrapper.findAll("button").find((b) => b.text() === "Change project");
    await button.trigger("keydown", { key: "Enter" });
    await vi.waitFor(() => expect(menuItems().length).toBeGreaterThan(0));
    return wrapper;
  }

  it("collapses one project's templates into a single card", () => {
    const templates = [
      { project: "PROJ-SHG", project_name: "Rural Women Entrepreneurs Study", template_name: "T1" },
      { project: "PROJ-SHG", project_name: "Rural Women Entrepreneurs Study", template_name: "T3" },
    ];

    const wrapper = mount(ProjectHeaderCard, { props: { templates, selectedProject: "ALL" } });

    expect(wrapper.vm.projectList.length).toBe(1);
    expect(wrapper.find("h1").text()).toBe("Rural Women Entrepreneurs Study");
    expect(wrapper.text()).toContain("0/2 Ready Offline");
    expect(wrapper.text(), "one project: nothing to change to").not.toContain("Change project");
  });

  it("keeps two projects that share a title apart, each with its id and its own surveys (#15)", async () => {
    const templates = [
      { project: "PROJ-SHG", project_name: "Rural Women Entrepreneurs Study", template_name: "T1" },
      { project: "OQP-001-001", project_name: "Rural Women Entrepreneurs Study", template_name: "T2" },
      { project: "PROJ-SHG", project_name: "Rural Women Entrepreneurs Study", template_name: "T3" },
    ];

    const wrapper = await openMenu(templates);

    expect(menuItems().map((item) => item.textContent.replace(/\s+/g, " ").trim())).toEqual([
      expect.stringMatching(/Rural Women Entrepreneurs Study.*PROJ-SHG/),
      expect.stringMatching(/Rural Women Entrepreneurs Study.*OQP-001-001/),
    ]);
    expect(wrapper.find("h1").text()).toBe("Rural Women Entrepreneurs Study PROJ-SHG");
    expect(wrapper.text()).toContain("0/2 Ready Offline");
    menuItems()[1].click();
    await vi.waitFor(() => expect(wrapper.find("h1").text()).toBe("Rural Women Entrepreneurs Study OQP-001-001"));
    expect(wrapper.text()).toContain("0/1 Ready Offline");
    wrapper.unmount();
  });

  it("shows no id beside a title only one project uses", async () => {
    const wrapper = await openMenu(TWO_PROJECTS);
    expect(wrapper.find("h1").text()).toBe("Dairy Project");
    expect(document.body.textContent).not.toContain("PROJ-");
    wrapper.unmount();
  });

  it("names a workspace by its title, and never by its raw id (#16)", () => {
    const templates = [
      { project: "PROJ-A", project_name: "Dairy Project", workspace: "WS-A", workspace_title: "Dairy Cooperative", template_name: "T1" },
      { project: "PROJ-B", project_name: "Solar Energy Survey", workspace: "WS-B", workspace_title: "", template_name: "T2" },
    ];

    const cardOf = (selectedProject) => mount(ProjectHeaderCard, { props: { templates, selectedProject } }).text();

    expect(cardOf("PROJ-A")).toContain("Dairy Cooperative");
    expect(cardOf("PROJ-A")).not.toContain("WS-A");
    expect(cardOf("PROJ-B")).toContain("Solar Energy Survey");
    expect(cardOf("PROJ-B")).not.toContain("WS-B");
  });

  it("changes the project from the menu, says which one it is, and keeps the choice", async () => {
    const wrapper = await openMenu(TWO_PROJECTS, "PROJ-A");
    expect(wrapper.text()).toContain("Project 1 of 2");
    menuItems()[1].click();
    await vi.waitFor(() => expect(wrapper.emitted("update:selectedProject")).toEqual([["PROJ-B"]]));
    await vi.waitFor(() => expect(wrapper.text()).toContain("Project 2 of 2"));
    expect(wrapper.find("h1").text()).toBe("Solar Energy Survey");
    expect(localStorage.getItem("omniquery_selected_project")).toBe("PROJ-B");
    wrapper.unmount();
  });

  // The page lists the surveys of the selected project, so it must be the one this card names
  describe("which project is selected on opening", () => {
    const picks = async (templates, selectedProject, saved) => {
      if (saved) localStorage.setItem("omniquery_selected_project", saved);
      const wrapper = mount(ProjectHeaderCard, { props: { templates, selectedProject } });
      await flushPromises();
      return wrapper.emitted("update:selectedProject")?.at(-1)[0] ?? selectedProject;
    };

    it("is the first of several, never all of them under one project's name", async () => {
      expect(await picks(TWO_PROJECTS, "ALL")).toBe("PROJ-A");
    });

    it("is the one picked last time", async () => {
      expect(await picks(TWO_PROJECTS, "ALL", "PROJ-B")).toBe("PROJ-B");
    });

    it("is the first when the one picked last time is gone", async () => {
      expect(await picks(TWO_PROJECTS, "PROJ-GONE", "PROJ-GONE")).toBe("PROJ-A");
      expect(localStorage.getItem("omniquery_selected_project"), "it may only be missing offline").toBe("PROJ-GONE");
    });

    it("is every survey when there is one project", async () => {
      expect(await picks(TWO_PROJECTS.slice(0, 1), "PROJ-GONE", "PROJ-GONE")).toBe("ALL");
    });
  });

  describe("project details button at 375px (#41)", () => {
    afterEach(() => setLanguages(useTranslation(), "en"));

    const mountCard = () =>
      mount(ProjectHeaderCard, {
        props: { templates: [{ project: "PROJ-A", project_name: "Dairy Project", template_name: "T1" }], selectedProject: "PROJ-A" },
      });
    const detailsButton = (wrapper) => wrapper.findAll("button").find((b) => b.find("span.sm\\:hidden").exists());

    // each label is one whole phrase, so a translation can reorder its words; the short one fits a phone
    const LABELS = {
      en: ["Project details", "Project details and training materials"],
      hi: ["प्रोजेक्ट विवरण", "प्रोजेक्ट विवरण और प्रशिक्षण सामग्री"],
    };

    for (const [language, [short, full]] of Object.entries(LABELS)) {
      it(`shows the short label on a phone and the full one from sm up, in ${language}`, async () => {
        setLanguages(useTranslation(), language);
        const wrapper = mountCard();
        const button = detailsButton(wrapper);
        expect(button, "details button").toBeDefined();
        expect(button.find("span.sm\\:hidden").text()).toBe(short);
        expect(button.find("span.hidden.sm\\:inline").text()).toBe(full);
        await button.trigger("click");
        expect(wrapper.emitted("open-project-details")).toEqual([["PROJ-A"]]);
      });
    }
  });

  it("names the project menu in Hindi", () => {
    setLanguages(useTranslation(), "hi");
    const wrapper = mount(ProjectHeaderCard, { props: { templates: TWO_PROJECTS, selectedProject: "PROJ-A" } });
    setLanguages(useTranslation(), "en");
    expect(wrapper.findAll("button").some((b) => b.text() === "प्रोजेक्ट बदलें")).toBe(true);
  });

  describe("each fact once (#18)", () => {
    const RGAVP = "Rajasthan Grameen Aajeevika Vikas Parishad (RGAVP)";
    const card = (template) =>
      mount(ProjectHeaderCard, { props: { templates: [{ project: "PROJ-1", project_name: "SVEP Baseline", name: "T1", ...template }], selectedProject: "ALL" } });
    const count = (wrapper, text) => wrapper.text().split(text).length - 1;

    it("does not repeat the title as the description, whatever its case or spacing", () => {
      const wrapper = card({ project_description: "  svep   baseline " });
      expect(wrapper.text().toLowerCase().split("svep").length - 1).toBe(1);
    });

    it("shows a description that says something new", () => {
      expect(card({ project_description: "A study of micro-enterprises." }).text()).toContain("A study of micro-enterprises.");
    });

    it("hides the workspace when the grantor already names it", () => {
      expect(count(card({ workspace_title: RGAVP, grantor_organization: `${RGAVP} / SVEP` }), RGAVP)).toBe(1);
    });

    it("shows the workspace when it is not the grantor", () => {
      expect(card({ workspace_title: "Udaipur Cluster", grantor_organization: `${RGAVP} / SVEP` }).text()).toContain("Udaipur Cluster");
    });
  });

  it("does not duplicate project title when description is identical to title (Issue #18)", () => {
    const templates = [
      {
        project: "PROJ-DUPE",
        project_name: "Clean Water Mission",
        description: "Clean Water Mission",
        grantor_organization: "State Health Dept",
        template_name: "T1",
      },
    ];

    const wrapper = mount(ProjectHeaderCard, {
      props: {
        templates,
        selectedProject: "ALL",
      },
    });

    const matches = wrapper.text().match(/Clean Water Mission/g) || [];
    // Title must occur only once in the card, NOT repeated as description
    expect(matches.length).toBe(1);
  });
});
