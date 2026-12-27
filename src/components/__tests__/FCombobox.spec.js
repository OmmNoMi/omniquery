import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import FCombobox from "../common/FCombobox.vue";

describe("FCombobox Accessibility & Interaction (WCAG 2.2 AA)", () => {
  const sampleOptions = [
    { label: "Jaipur", value: "JPR" },
    { label: "Jodhpur", value: "JDH" },
    { label: "Udaipur", value: "UDP" },
  ];

  it("renders with correct ARIA combobox attributes", () => {
    const wrapper = mount(FCombobox, {
      props: {
        modelValue: "",
        options: sampleOptions,
        placeholder: "Select district...",
      },
    });

    const trigger = wrapper.find('button[role="combobox"]');
    expect(trigger.exists()).toBe(true);
    expect(trigger.attributes("aria-expanded")).toBe("false");
    expect(trigger.attributes("aria-haspopup")).toBe("listbox");
    expect(wrapper.text()).toContain("Select district...");
  });

  it("opens dropdown and updates aria-expanded to true upon click", async () => {
    const wrapper = mount(FCombobox, {
      props: {
        modelValue: "",
        options: sampleOptions,
      },
    });

    const trigger = wrapper.find('button[role="combobox"]');
    await trigger.trigger("click");

    expect(trigger.attributes("aria-expanded")).toBe("true");
    const listbox = wrapper.find('[role="listbox"]');
    expect(listbox.exists()).toBe(true);

    const options = wrapper.findAll('button[role="option"]');
    expect(options.length).toBe(3);
    expect(options[0].text()).toContain("Jaipur");
  });

  it("selects an option in single-select mode and emits update:modelValue", async () => {
    const wrapper = mount(FCombobox, {
      props: {
        modelValue: "",
        options: sampleOptions,
      },
    });

    await wrapper.find('button[role="combobox"]').trigger("click");
    const optionButtons = wrapper.findAll('button[role="option"]');
    await optionButtons[1].trigger("click"); // Click Jodhpur

    expect(wrapper.emitted("update:modelValue")).toBeTruthy();
    expect(wrapper.emitted("update:modelValue")[0]).toEqual(["JDH"]);
  });

  it("supports multi-select mode and emits updated array", async () => {
    const wrapper = mount(FCombobox, {
      props: {
        modelValue: ["JPR"],
        options: sampleOptions,
        multiple: true,
      },
    });

    await wrapper.find('button[role="combobox"]').trigger("click");
    const optionButtons = wrapper.findAll('button[role="option"]');
    await optionButtons[1].trigger("click"); // Toggle JDH

    expect(wrapper.emitted("update:modelValue")).toBeTruthy();
    expect(wrapper.emitted("update:modelValue")[0][0]).toContain("JPR");
    expect(wrapper.emitted("update:modelValue")[0][0]).toContain("JDH");
  });

  it("closes the dropdown when Escape key is pressed", async () => {
    const wrapper = mount(FCombobox, {
      props: {
        modelValue: "",
        options: sampleOptions,
      },
    });

    const trigger = wrapper.find('button[role="combobox"]');
    await trigger.trigger("click");
    expect(trigger.attributes("aria-expanded")).toBe("true");

    await trigger.trigger("keydown", { key: "Escape" });
    expect(trigger.attributes("aria-expanded")).toBe("false");
  });

  it("filters options dynamically through the search input", async () => {
    const wrapper = mount(FCombobox, {
      props: {
        modelValue: "",
        options: sampleOptions,
      },
    });

    await wrapper.find('button[role="combobox"]').trigger("click");
    const searchInput = wrapper.find('input[type="text"]');
    expect(searchInput.exists()).toBe(true);

    await searchInput.setValue("Udai");
    const visibleOptions = wrapper.findAll('button[role="option"]');
    expect(visibleOptions.length).toBe(1);
    expect(visibleOptions[0].text()).toContain("Udaipur");
  });

  describe("keys in the open list", () => {
    const open = async (props) => {
      const wrapper = mount(FCombobox, {
        attachTo: document.body,
        props: { options: sampleOptions, "onUpdate:modelValue": (modelValue) => wrapper.setProps({ modelValue }), ...props },
      });
      await wrapper.find("button[role=combobox]").trigger("keydown", { key: " " });
      return wrapper;
    };
    const press = (wrapper, key, on = "input") => wrapper.find(on).trigger("keydown", { key });
    const isOpen = (wrapper) => wrapper.find("button[role=combobox]").attributes("aria-expanded") === "true";

    it("many answers: Space ticks and unticks, Enter keeps them and moves on", async () => {
      const wrapper = await open({ multiple: true, modelValue: [] });
      await press(wrapper, " ");
      await press(wrapper, "ArrowDown");
      await press(wrapper, " ");
      expect(wrapper.props("modelValue")).toEqual(["JPR", "JDH"]);
      await press(wrapper, " ");
      expect(wrapper.props("modelValue")).toEqual(["JPR"]);
      expect(wrapper.emitted("enter")).toBeUndefined();
      await press(wrapper, "Enter");
      expect(wrapper.props("modelValue")).toEqual(["JPR"]);
      expect(isOpen(wrapper)).toBe(false);
      expect(wrapper.emitted("enter")).toHaveLength(1);
      wrapper.unmount();
    });

    it("many answers: after a search Enter ticks the match, and the next Enter moves on", async () => {
      const wrapper = await open({ multiple: true, modelValue: ["JPR"] });
      await wrapper.find("input").setValue("udai");
      await press(wrapper, "Enter");
      expect(wrapper.props("modelValue")).toEqual(["JPR", "UDP"]);
      expect(wrapper.find("input").element.value).toBe("");
      expect(wrapper.emitted("enter")).toBeUndefined();
      await press(wrapper, "Enter");
      expect(wrapper.props("modelValue")).toEqual(["JPR", "UDP"]);
      expect(wrapper.emitted("enter")).toHaveLength(1);
      wrapper.unmount();
    });

    it("Space is a space while a search is typed, and ticks once the arrows are used", async () => {
      const wrapper = await open({ multiple: true, modelValue: [] });
      await wrapper.find("input").setValue("j");
      await press(wrapper, " ");
      expect(wrapper.props("modelValue")).toEqual([]);
      await press(wrapper, "ArrowDown");
      await press(wrapper, " ");
      expect(wrapper.props("modelValue")).toEqual(["JDH"]);
      wrapper.unmount();
    });

    it("many answers: an option clicked with the mouse takes the same keys", async () => {
      const wrapper = await open({ multiple: true, modelValue: [] });
      const option = wrapper.findAll("[role=option]")[1];
      option.element.focus();
      await option.trigger("click");
      await option.trigger("keydown", { key: "ArrowDown" });
      expect(document.activeElement.textContent).toContain("Udaipur");
      await wrapper.findAll("[role=option]")[2].trigger("keydown", { key: " " });
      expect(wrapper.props("modelValue")).toEqual(["JDH", "UDP"]);
      await wrapper.findAll("[role=option]")[2].trigger("keydown", { key: "Enter" });
      expect(wrapper.props("modelValue")).toEqual(["JDH", "UDP"]);
      expect(wrapper.emitted("enter")).toHaveLength(1);
      wrapper.unmount();
    });

    it("one answer: the list opens on the chosen option, and Enter picks and moves on", async () => {
      const wrapper = await open({ modelValue: "JDH" });
      const active = wrapper.find("input").attributes("aria-activedescendant");
      expect(document.getElementById(active).textContent).toContain("Jodhpur");
      await press(wrapper, "Enter");
      expect(wrapper.props("modelValue")).toBe("JDH");
      expect(isOpen(wrapper)).toBe(false);
      expect(wrapper.emitted("enter")).toHaveLength(1);
      wrapper.unmount();
    });

    it("closed: Enter opens an unanswered list and moves on from an answered one", async () => {
      for (const [modelValue, opens] of [[[], true], [["JPR"], false]]) {
        const wrapper = mount(FCombobox, { props: { options: sampleOptions, multiple: true, modelValue } });
        await press(wrapper, "Enter", "button[role=combobox]");
        expect(isOpen(wrapper)).toBe(opens);
        expect(wrapper.emitted("enter")?.length ?? 0).toBe(opens ? 0 : 1);
      }
    });

    it("a held key does nothing more than one press", async () => {
      const wrapper = await open({ multiple: true, modelValue: [] });
      for (const key of [" ", "Enter"]) await wrapper.find("input").trigger("keydown", { key, repeat: true });
      expect(wrapper.props("modelValue")).toEqual([]);
      expect(isOpen(wrapper)).toBe(true);
      wrapper.unmount();
    });
  });
});
