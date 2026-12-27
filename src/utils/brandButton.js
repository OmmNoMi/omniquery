// OmniQuery's own green looks for a frappe-ui Button. The UI is ours, built on frappe-ui: Button
// brings the focus ring, sizes and icons, and these classes in src/styles/main.css bring the brand
// colours for light and dark mode (frappe-ui's own green theme fails contrast, see AGENTS.md).
// Primary is the one main action on a screen or card; soft is a quieter one beside it.
// For a link, give the Button an href and target="_self" (frappe-ui opens a new tab without it).
// test/guards/button_variants.test.js checks their contrast.
export const primaryButtonProps = { variant: "solid", theme: "gray", class: "button-primary" };
export const softButtonProps = { variant: "outline", theme: "gray", class: "button-soft" };

// A Button on the sage bar at the top. `tone` is "warning" or "danger" when it needs attention.
export function barButtonProps(tone) {
  return { variant: "outline", theme: "gray", class: tone ? `button-bar-${tone}` : "button-bar" };
}
