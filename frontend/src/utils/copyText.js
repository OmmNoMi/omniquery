// Puts text on the clipboard, and throws when the browser refuses. VueUse's useClipboard can't tell:
// from 14 on it reports a refused copy as copied. execCommand covers a site without https, where
// there is no Clipboard API.
export async function copyText(text) {
  let refusal;
  try {
    return await navigator.clipboard.writeText(text);
  } catch (e) {
    if (navigator.clipboard) refusal = e;
  }
  const field = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
  field.style.cssText = "position:fixed;opacity:0";
  // inside the open dialog, if any: its focus trap takes the selection back from a field outside it
  const focused = document.activeElement;
  (focused?.closest("[role=dialog]") || document.body).appendChild(field);
  field.select();
  const copied = document.execCommand?.("copy");
  field.remove();
  focused?.focus?.({ preventScroll: true });
  if (!copied) throw refusal || new Error("The browser refused the copy");
}
