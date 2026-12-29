import { describe, it, expect, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import { useTextScale } from "../useTextScale";

describe("useTextScale", () => {
  afterEach(() => {
    localStorage.clear();
    delete window.frappe;
  });

  function openApp() {
    let scale;
    mount({ template: "<div />", setup: () => void (scale = useTextScale()) });
    return scale;
  }

  it("starts at the site's size until one is chosen on the device", () => {
    expect(openApp().textSize.value).toBe("md");
    window.frappe = { omniquery_settings: { text_size: "lg" } };
    const { textSize, setTextSize } = openApp();
    expect(textSize.value).toBe("lg");
    expect(document.documentElement.classList.contains("text-scale-lg")).toBe(true);
    expect(localStorage.getItem("omniquery_text_size"), "only a choice is saved").toBeNull();
    setTextSize("xl");
    expect(openApp().textSize.value).toBe("xl");
  });
});
