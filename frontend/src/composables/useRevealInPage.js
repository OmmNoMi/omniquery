import { createSharedComposable, until, useMousePressed, usePreferredReducedMotion } from "@vueuse/core";

// One set of listeners for every card on the page, not one per card
const useReducedMotion = createSharedComposable(usePreferredReducedMotion);
const useSharedMousePressed = createSharedComposable(() => useMousePressed({ capture: true, touch: false, drag: false }));

// True while focusInPlace() moves focus
let held = false;

// Focuses an element with the page left where it is: the card it is in doesn't bring itself to the
// top. For a caller that places the page itself. Cancelling the card's scroll afterwards is not
// enough, since Chrome can still draw one frame of it.
export function focusInPlace(el) {
  held = true;
  try {
    el?.focus({ preventScroll: true });
  } finally {
    held = false;
  }
}

// Scrolls the page just enough to show an element, such as the option a card's arrow keys moved to.
// The browser keeps it clear of the sticky header and the section footer (html's scroll padding in
// main.css) and of a grouped or matrix card's own header (the card's scroll margin), so the card
// doesn't measure any of them.
// block "start" brings a whole card to the top, when the surveyor comes into it.
// Pressing a mouse button focuses the control under it, and a scroll before the button is let go
// moves the control away, so the click is lost: the scroll waits for the release.
export function useRevealInPage() {
  const motion = useReducedMotion();
  const { pressed } = useSharedMousePressed();
  return async (el, block = "nearest") => {
    if (held) return;
    if (pressed.value) await until(pressed).toBe(false);
    el?.scrollIntoView?.({ block, inline: "nearest", behavior: motion.value === "reduce" ? "auto" : "smooth" });
  };
}
