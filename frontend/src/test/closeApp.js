/**
 * Closes a mounted App as closing the page does: a draft save still waiting (useSurveyApp saves 300 ms
 * after an answer) never runs. After a plain unmount it does, and writes the draft into the next test,
 * which then opens it as its own (#156).
 */
export function closeApp(wrapper) {
  if (!wrapper) return;
  wrapper.vm.s.activeTemplate = null; // with no survey open there is nothing to save
  wrapper.unmount();
}
