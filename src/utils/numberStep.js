// What Left and Right do in a number box that has − and + buttons: -1, 1, or 0 for any other key.
// With a modifier they keep the browser's meaning (Shift+Left selects, Alt+Left goes back).
export function stepOfKey(e) {
  if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return 0;
  return { ArrowLeft: -1, ArrowRight: 1 }[e.key] || 0;
}
