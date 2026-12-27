import { describe, it, expect, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { useRevealInPage } from "../useRevealInPage";

// A card scrolls into place when the surveyor comes into it, but never under a pressed mouse button:
// the control would move away before the release, and the click would be lost.
function setup() {
  let reveal;
  const wrapper = mount(defineComponent({ setup: () => ((reveal = useRevealInPage()), () => h("div")) }));
  const el = { scrollIntoView: vi.fn() };
  return { wrapper, el, reveal };
}
const mouse = (type) => window.dispatchEvent(new MouseEvent(type));

describe("useRevealInPage", () => {
  it("scrolls at once when no mouse button is down, as from the keyboard", () => {
    const { wrapper, el, reveal } = setup();
    reveal(el, "start");
    expect(el.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
    wrapper.unmount();
  });

  it("waits for the release while a mouse button is down", async () => {
    const { wrapper, el, reveal } = setup();
    mouse("mousedown");
    reveal(el);
    await flushPromises();
    expect(el.scrollIntoView).not.toHaveBeenCalled();
    mouse("mouseup");
    await flushPromises();
    expect(el.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(el.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "nearest" }));
    wrapper.unmount();
  });
});
