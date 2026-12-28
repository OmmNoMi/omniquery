import { describe, it, expect, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { focusInPlace, useRevealInPage } from "../useRevealInPage";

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

  // A section that opens puts focus on its first question with the page at the top. The card's own
  // scroll must not start: Chrome can draw one frame of it after it is cancelled.
  it("leaves the page alone while focusInPlace moves focus, and scrolls again after", () => {
    const { wrapper, el, reveal } = setup();
    const card = document.body.appendChild(document.createElement("input"));
    card.addEventListener("focusin", () => reveal(el, "start"));
    focusInPlace(card);
    expect(document.activeElement).toBe(card);
    expect(el.scrollIntoView).not.toHaveBeenCalled();
    card.blur();
    card.focus();
    expect(el.scrollIntoView).toHaveBeenCalledTimes(1);
    focusInPlace(null); // a section with nothing to focus
    card.remove();
    wrapper.unmount();
  });
});
