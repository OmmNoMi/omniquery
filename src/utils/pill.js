// The one look for a status or a small label: frappe-ui's Badge in our colours, which are set for light
// and dark mode in src/styles/main.css. Use it as <Badge v-bind="pillProps('green')">, with an icon in
// the #prefix slot. A tone says what the pill means: green done or online, amber waiting, red needs a
// person, blue for information, gray for everything else.
export const PILL_TONES = ["green", "amber", "red", "blue", "gray"];

export function pillProps(tone = "gray") {
  return { size: "md", variant: "subtle", theme: "gray", class: `pill pill-${tone}` };
}
