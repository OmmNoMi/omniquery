import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { classTokens, elementClasses, elementProp, getSourceFiles } from "./sourceFiles";
import { buttonElements, buttonWrappers, forwardsAttrsToButton } from "./frappeButtons";
import { choiceButtonProps, CHOICE_SELECTED_CLASS } from "../../src/utils/choiceButton";
import { primaryButtonProps, softButtonProps } from "../../src/utils/brandButton";
import { contrastRatio, themeColour } from "./contrast";

// Button colours come from variant and theme. frappe-ui Button puts its own colour classes
// (subtle/gray by default) on the same element as a class prop, and in the built CSS its
// bg-surface-* and text-ink-* tokens come later and win: a Button styled "bg-emerald-600
// text-white" renders white text on near-white, about 1.1:1 (focus mode, the section footer and
// selected answers all did). Pick the look with variant (solid, subtle, outline, ghost) and theme
// (gray, blue, green, red); for an answer choice use choiceButtonProps in src/utils/choiceButton.js,
// whose selected green look is a class in src/styles/main.css (checked at the bottom of this file).
// OmniQuery's green buttons are our own looks, applied the same way: primaryButtonProps for a card's
// main action and softButtonProps for a lighter green one, both in src/utils/brandButton.js.
// Keep theme gray. frappe-ui builds only gray from its light/dark tokens in every variant: green's
// subtle, outline and ghost text is a fixed text-green-800, which is 1.5:1 on its own dark-mode
// background, solid green is 3.1:1 in light mode, and blue and red hover with fixed colours too.
// Solid red (bg-surface-red-5, text-ink-white) is tokens, so it stays for destructive actions.
// Existing uses per file are counted below. New code adds none, and a file may only go down:
// lower its count when you move a Button to variant and theme. The rest are on ROADMAP.md.

const appDir = path.resolve(__dirname, "../..");
const rel = (file) => path.relative(appDir, file);

export const BUTTON_COLOR_ALLOWLIST = {
  "src/components/common/FRating.vue": 1,
  "src/components/header/CompactHeader.vue": 3,
};

const PALETTE =
  "white|black|transparent|current|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|surface|ink|outline";
// a colour utility, under any variant prefix (hover:, dark:, sm:) and with or without `!`
const COLOR_CLASS = new RegExp(`^(?:[\\w-]+:)*!?(?:bg|text|border(?:-[trblxy])?|ring|divide)-(?:\\[#|(?:${PALETTE})(?:-|$|/))`);

export const colorClasses = (classText) => classTokens(classText).filter((t) => COLOR_CLASS.test(t));

// frappe-ui Buttons in a .vue file that carry colour classes: [{ line, classes }]
export function coloredButtons(source) {
  return buttonElements(source)
    .map((node) => ({ line: node.loc.start.line, classes: colorClasses(elementClasses(node)) }))
    .filter((hit) => hit.classes.length);
}

// frappe-ui Buttons whose theme can be anything but gray, or red on a solid Button: [{ line, theme }]
export function nonGrayThemes(source, wrapperTags = []) {
  return buttonElements(source, wrapperTags)
    .map((node) => ({ line: node.loc.start.line, theme: elementProp(node, "theme"), variant: elementProp(node, "variant") }))
    .filter(({ theme, variant }) => /\b(green|blue)\b/.test(theme) || (/\bred\b/.test(theme) && variant !== "solid"))
    .map(({ line, theme }) => ({ line, theme }));
}

// frappe-ui 1.x Button has these sizes only. It gives any other one no height, padding or corners, and
// says nothing: focus mode's Next shrank to a 24px bar when "xl" went away.
export function unknownSizes(source, wrapperTags = []) {
  return buttonElements(source, wrapperTags)
    .map((node) => ({ line: node.loc.start.line, size: elementProp(node, "size") }))
    .filter(({ size }) => /\b\d?xl\b/.test(size || ""));
}

describe("Button sizes", () => {
  it("are ones frappe-ui 1.x has", () => {
    const files = getSourceFiles(path.join(appDir, "src"), [".vue"]);
    const hits = files.flatMap((file) => unknownSizes(fs.readFileSync(file, "utf8")).map((hit) => `${rel(file)}:${hit.line} ${hit.size}`));
    expect(hits, 'use size="lg" with the button-xl class from src/styles/main.css').toEqual([]);
  });

  it("catches a removed size, fixed or chosen at run time", () => {
    const sfc = (attrs) => `<template><Button ${attrs} /></template><script setup>import { Button } from "frappe-ui";</script>`;
    expect(unknownSizes(sfc('size="xl"'))).toHaveLength(1);
    expect(unknownSizes(sfc(`:size="big ? '2xl' : 'lg'"`))).toHaveLength(1);
    expect(unknownSizes(sfc('size="lg" class="button-xl"'))).toEqual([]);
  });
});

describe("Button colours come from variant and theme", () => {
  const files = getSourceFiles(path.join(appDir, "src"), [".vue"]);

  it("found source files in src/", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("adds no colour classes to a frappe-ui Button (use variant and theme)", () => {
    const over = files
      .map((file) => [rel(file), coloredButtons(fs.readFileSync(file, "utf8"))])
      .filter(([file, hits]) => hits.length > (BUTTON_COLOR_ALLOWLIST[file] || 0))
      .map(([file, hits]) => `${file}: ${hits.length} > ${BUTTON_COLOR_ALLOWLIST[file] || 0}\n${hits.map((h) => `  line ${h.line}: ${h.classes.join(" ")}`).join("\n")}`);
    expect(over, `Buttons with colour classes:\n${over.join("\n")}`).toEqual([]);
  });

  it("keeps the allowlist exact, so a fixed file lowers its count", () => {
    const stale = Object.entries(BUTTON_COLOR_ALLOWLIST)
      .map(([file, allowed]) => [file, allowed, fs.existsSync(path.join(appDir, file)) ? coloredButtons(fs.readFileSync(path.join(appDir, file), "utf8")).length : 0])
      .filter(([, allowed, found]) => found < allowed)
      .map(([file, allowed, found]) => `${file}: allowlist says ${allowed}, found ${found}`);
    expect(stale, `Lower these counts:\n${stale.join("\n")}`).toEqual([]);
  });

  it("keeps every Button on theme gray, or solid red for a destructive action", () => {
    const wrappers = buttonWrappers(files);
    expect(wrappers, "SurveyModeMenu passes its attributes to a Button").toContain("SurveyModeMenu");
    const off = files
      .flatMap((file) => nonGrayThemes(fs.readFileSync(file, "utf8"), wrappers).map((hit) => `${rel(file)}:${hit.line} theme ${hit.theme}`));
    expect(off, `Use theme gray (see the note at the top of this file):\n${off.join("\n")}`).toEqual([]);
    for (const selected of [true, false]) expect(choiceButtonProps(selected).theme).toBe("gray");
  });

  it("finds a non-gray theme, static or bound, and allows solid red", () => {
    const sfc = (template) => `<template>${template}</template><script setup>import { Button as B } from "frappe-ui";</script>`;
    expect(nonGrayThemes(sfc(`<B variant="subtle" theme="green"/>`))).toEqual([{ line: 1, theme: "green" }]);
    expect(nonGrayThemes(sfc(`<B :theme="on ? 'blue' : 'gray'"/>`))).toHaveLength(1);
    expect(nonGrayThemes(sfc(`<B variant="outline" theme="red"/>`))).toHaveLength(1);
    expect(nonGrayThemes(sfc(`<B variant="solid" theme="red"/><B theme="gray"/><B/>`))).toEqual([]);
    // a component that hands its attributes to a Button counts; a frappe-ui Badge (tokens) does not
    expect(nonGrayThemes(sfc(`<ModeMenu theme="green"/><Badge theme="green"/>`), ["ModeMenu"])).toEqual([{ line: 1, theme: "green" }]);
    expect(forwardsAttrsToButton(sfc(`<B v-bind="$attrs" :label="x"/>`))).toBe(true);
    expect(forwardsAttrsToButton(sfc(`<B v-bind="props"/><div v-bind="$attrs"/>`))).toBe(false);
  });

  it("finds colour classes on Button under any local name, prefix or branch, and nothing else", () => {
    const sfc = (template, script = `import { Button } from "frappe-ui";`) => `<template>${template}</template><script setup>${script}</script>`;
    expect(coloredButtons(sfc(`<Button class="bg-emerald-600 text-white"/>`))).toEqual([{ line: 1, classes: ["bg-emerald-600", "text-white"] }]);
    expect(coloredButtons(sfc(`<Btn :class="[on ? 'dark:hover:bg-[#1c2c22]' : '!text-slate-700']"/>`, `import { Button as Btn } from "frappe-ui";`))).toHaveLength(1);
    expect(coloredButtons(sfc(`<div v-if="a"></div><Button v-else class="border-emerald-500/60"/>`))).toHaveLength(1);
    expect(coloredButtons(sfc(`<Button class="bg-surface-gray-2"/>`))).toHaveLength(1);
    // layout, size and alignment classes are fine, and so are colours on other elements
    expect(coloredButtons(sfc(`<Button variant="solid" class="w-full !h-auto text-left text-xs rounded-xl border-2 shadow-md"/>`))).toEqual([]);
    expect(coloredButtons(sfc(`<div class="bg-emerald-600 text-white"><Button variant="solid"/></div>`))).toEqual([]);
    // a Button component that is not frappe-ui's is not checked
    expect(coloredButtons(sfc(`<Button class="bg-red-500"/>`, `import Button from "./MyButton.vue";`))).toEqual([]);
  });
});

// The rule main.css gives a selected choice, light or dark: { background, color, edge } as hex
export function selectedChoiceColours(css, dark = false) {
  const sel = `${dark ? "\\.dark\\s+" : "(?:^|\\n)"}button\\.${CHOICE_SELECTED_CLASS}\\s*,`;
  const m = css.match(new RegExp(`${sel}[^{]*\\{([^}]*)\\}`));
  if (!m) return null;
  const prop = (name) => themeColour(m[1].match(new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+);`))?.[1]);
  return { background: prop("background-color"), color: prop("color"), edge: prop("border-color") };
}

describe("A selected answer choice reads in sunlight", () => {
  const css = fs.readFileSync(path.join(appDir, "src/styles/main.css"), "utf8");
  // the cards a choice sits on
  const CARDS = { light: ["#ffffff", "#f8fafc"], dark: ["#0f172a", "#1e293b"] };

  it("marks only the selected choice, on the outline gray Button", () => {
    expect(choiceButtonProps(true)).toEqual({ variant: "outline", theme: "gray", class: CHOICE_SELECTED_CLASS });
    expect(choiceButtonProps(false)).toEqual({ variant: "outline", theme: "gray" });
  });

  for (const mode of ["light", "dark"]) {
    it(`gives it 7:1 text and a 3:1 edge in ${mode} mode`, () => {
      const c = selectedChoiceColours(css, mode === "dark");
      expect(c, `src/styles/main.css styles ${mode === "dark" ? ".dark " : ""}button.${CHOICE_SELECTED_CLASS}`).toBeTruthy();
      expect(c.background && c.color && c.edge, `${mode}: background-color, color and border-color as theme() colours`).toBeTruthy();
      expect(contrastRatio(c.color, c.background)).toBeGreaterThanOrEqual(7);
      for (const card of CARDS[mode]) expect(contrastRatio(c.edge, card), `${mode} edge on ${card}`).toBeGreaterThanOrEqual(3);
    });
  }

  it("reads the light and dark rules apart", () => {
    const sample = `button.x {}\nbutton.${CHOICE_SELECTED_CLASS},\nbutton.${CHOICE_SELECTED_CLASS}:hover {\n  background-color: theme("colors.emerald.50");\n  border-color: theme("colors.emerald.700");\n  color: theme("colors.emerald.900");\n}\n.dark button.${CHOICE_SELECTED_CLASS},\n.dark button.${CHOICE_SELECTED_CLASS}:hover {\n  background-color: theme("colors.emerald.950");\n  border-color: theme("colors.emerald.400");\n  color: theme("colors.emerald.50");\n}`;
    expect(selectedChoiceColours(sample).background).toBe(themeColour(`theme("colors.emerald.50")`));
    expect(selectedChoiceColours(sample).color).toBe(themeColour(`theme("colors.emerald.900")`));
    expect(selectedChoiceColours(sample, true).color).toBe(themeColour(`theme("colors.emerald.50")`));
    expect(selectedChoiceColours("button.other { color: red; }")).toBeNull();
  });
});

// The colours main.css gives one of our green buttons: { background, color, edge, hover } as hex. The
// dark rule lies over the light one, as in the browser. A disabled Button keeps frappe-ui's look.
export function brandButtonColours(css, name, dark = false) {
  const body = (selector) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.():]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] || "";
  const base = `button.${name}:not(:disabled)`;
  const bodies = (suffix) => [body(base + suffix), dark ? body(`.dark ${base}${suffix}`) : ""];
  const prop = (rules, key) => themeColour(rules.map((r) => r.match(new RegExp(`(?:^|[;\\s])${key}:\\s*([^;]+);`))?.[1]).filter(Boolean).pop());
  const rest = bodies("");
  const hover = bodies(":is(:hover, :active)");
  return { background: prop(rest, "background-color"), color: prop(rest, "color"), edge: prop(rest, "border-color"), hover: prop(hover, "background-color") };
}

describe("OmniQuery's green buttons read in light and dark", () => {
  const css = fs.readFileSync(path.join(appDir, "src/styles/main.css"), "utf8");
  const CARDS = { light: ["#ffffff", "#f8fafc"], dark: ["#0f172a", "#1e293b"] };

  it("puts them on gray frappe-ui Buttons", () => {
    expect(primaryButtonProps).toEqual({ variant: "solid", theme: "gray", class: "button-primary" });
    expect(softButtonProps).toEqual({ variant: "outline", theme: "gray", class: "button-soft" });
  });

  it("keeps the focus ring off the solid green button, where it would not show", () => {
    const rule = css.match(/\nbutton\.button-primary:focus-visible\s*\{([^}]*)\}/)?.[1] || "";
    expect(rule).toMatch(/outline: 2px solid var\(--outline-gray-3\)/);
    expect(rule).toMatch(/outline-offset: [2-9]px/);
  });

  for (const mode of ["light", "dark"]) {
    for (const { class: name } of [primaryButtonProps, softButtonProps]) {
      it(`${name} has 4.5:1 text in ${mode} mode, at rest and under the pointer`, () => {
        const c = brandButtonColours(css, name, mode === "dark");
        expect(c.background && c.color && c.hover, `${name}: background-color, color and a hover background`).toBeTruthy();
        expect(contrastRatio(c.color, c.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(c.color, c.hover)).toBeGreaterThanOrEqual(4.5);
      });
    }

    it(`button-soft has a 3:1 edge on a card in ${mode} mode`, () => {
      const { edge } = brandButtonColours(css, softButtonProps.class, mode === "dark");
      for (const card of CARDS[mode]) expect(contrastRatio(edge, card), `${mode} edge on ${card}`).toBeGreaterThanOrEqual(3);
    });
  }
});
