import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { contrastRatio, themeColour } from "./contrast";
import { PILL_TONES } from "../../src/utils/pill";
import { elementClassNames, elementProp, getSourceFiles, templateElements } from "./sourceFiles";

// OmniQuery's look is its own layer over frappe-ui, and each part of it is defined once, in
// src/styles/main.css: .card, .inset-box, the .tint-* boxes, .pill, .question-card and its states, and
// the .app-bar. Cards were written out by hand on 14 screens and pills in 20 places, and they drifted:
// two radii, five greens, a green edge that dark mode lost. To change a look, change its class there.
// A pill is frappe-ui's Badge with pillProps (src/utils/pill.js), a question's card takes
// questionCardClass (src/utils/questionCard.js). A look that main.css does not have yet goes there too.

const appDir = path.resolve(__dirname, "../..");
const files = getSourceFiles(path.join(appDir, "src"), [".vue"]);

// a rounded-[4px] box is a drawn tick box, and px-0.5 the drawn switch: neither is a card or a pill
const ROUNDED = /^rounded-(?!full|none|\[)/;
const LOOKS = [
  { name: "a white bordered box: use .card", parts: [/^bg-white(\/|$)/, /^border(-\d)?$/, ROUNDED] },
  { name: "a grey bordered box: use .inset-box", parts: [/^bg-slate-50(\/|$)/, /^border(-\d)?$/, ROUNDED] },
  { name: "a tinted bordered box: use .tint-green, -amber, -red or -blue", parts: [/^bg-(emerald|green|amber|yellow|rose|red|blue|sky)-(50|100)(\/|$)/, /^border(-\d)?$/, ROUNDED] },
  { name: "a pill: use Badge with pillProps", parts: [/^rounded-full$/, /^px-[1-9]/, /^(bg-|border$)/] },
  { name: "a question card's state: use questionCardClass", parts: [/^question-card(-(idle|focused|completed|error|not-applicable))?$/] },
];

// Looks written out by hand in a .vue file's template: [{ line, name }]
export function handmadeLooks(source) {
  return templateElements(source).flatMap((node) => {
    const names = elementClassNames(node);
    return LOOKS.filter(({ parts }) => parts.every((part) => names.some((name) => part.test(name))))
      .map(({ name }) => ({ line: node.loc.start.line, name }));
  });
}

// Colours typed as a value, which dark mode can't change: [{ line, value }]
export function typedColours(source) {
  const COLOUR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:rgb|hsl)a?\(/i;
  return templateElements(source).flatMap((node) =>
    [elementClassNames(node).filter((name) => name.includes("[")).join(" "), elementProp(node, "style") || ""]
      .filter((value) => COLOUR.test(value))
      .map((value) => ({ line: node.loc.start.line, value })));
}

// frappe-ui's text sizes set a weight too, so `font-bold sm:text-lg` is regular on a wide screen.
// Repeat the weight at that width (sm:font-bold). Sizes with a weight in the name are fine: [{ line, name }]
export function lostWeights(source) {
  return templateElements(source).flatMap((node) => {
    const names = elementClassNames(node);
    if (!names.some((name) => /^font-(medium|semibold|bold|extrabold|black)$/.test(name))) return [];
    return names
      .filter((name) => /^(sm|md|lg|xl):text-(2xs|xs|sm|base|lg|\d?xl)$/.test(name))
      .filter((name) => !names.some((other) => other.startsWith(`${name.split(":")[0]}:font-`) && !/:font-(mono|sans)$/.test(other)))
      .map((name) => ({ line: node.loc.start.line, name }));
  });
}

const report = (find, show) => files.flatMap((file) =>
  find(fs.readFileSync(file, "utf8")).map((hit) => `${path.relative(appDir, file)}:${hit.line} ${show(hit)}`));

describe("Each look is defined once", () => {
  it("has no card, box, pill or question state written out in a template", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(report(handmadeLooks, (hit) => hit.name)).toEqual([]);
  });

  it("has no colour typed as a value in a template", () => {
    expect(report(typedColours, (hit) => hit.value)).toEqual([]);
  });

  it("keeps a heading's weight when its size changes on a wide screen", () => {
    expect(report(lostWeights, (hit) => hit.name)).toEqual([]);
    expect(lostWeights(sfc(`class="font-bold sm:text-lg"`))).toHaveLength(1);
    expect(lostWeights(sfc(`class="font-bold sm:font-mono sm:text-lg"`))).toHaveLength(1);
    expect(lostWeights(sfc(`class="font-bold sm:text-lg sm:font-bold"`))).toEqual([]);
  });

  const sfc = (attrs) => `<template><div ${attrs}></div></template>`;

  it("catches a copy, also when half of it is bound", () => {
    expect(handmadeLooks(sfc(`class="p-4 rounded-8 border bg-white"`))).toHaveLength(1);
    expect(handmadeLooks(sfc(`class="p-4 rounded-7 border" :class="late ? 'bg-amber-50/90' : 'bg-slate-50'"`))).toHaveLength(2);
    expect(handmadeLooks(sfc(`class="px-2 rounded-full bg-blue-100"`))).toHaveLength(1);
    expect(handmadeLooks(sfc(`:class="{ 'question-card-focused': on }"`))).toHaveLength(1);
    expect(typedColours(sfc(`class="bg-[#10b981]"`))).toHaveLength(1);
    expect(typedColours(sfc(`style="color: #fff"`))).toHaveLength(1);
  });

  it("lets our looks, dots and our own colours through", () => {
    for (const attrs of [`class="card p-4"`, `class="w-2 h-2 rounded-full bg-emerald-500"`, `class="text-emerald-700 border-t bg-white"`, `class="question-card-header"`]) {
      expect(handmadeLooks(sfc(attrs)), attrs).toEqual([]);
    }
    expect(typedColours(sfc(`class="top-[var(--app-header-height)]" style="width: 40%"`))).toEqual([]);
  });
});

// What main.css sets for an exact selector: { background, color } as hex
export function ruleColours(css, selector) {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) return {};
  const body = css.slice(start, css.indexOf("}", start));
  const colour = (key) => {
    const value = body.match(new RegExp(`[;{\\s]${key}:\\s*([^;]+);`))?.[1];
    return value && (/^#[0-9a-f]{6}$/i.test(value) ? value : themeColour(value));
  };
  return { background: colour("background-color"), color: colour("color") };
}

describe("Pills and header buttons read in light and dark", () => {
  const css = fs.readFileSync(path.join(appDir, "src/styles/main.css"), "utf8");
  for (const mode of ["", ".dark "]) {
    for (const tone of PILL_TONES) {
      it(`${mode}pill-${tone} has 4.5:1 text`, () => {
        const { background, color } = ruleColours(css, `${mode}.pill-${tone}`);
        expect(background && color).toBeTruthy();
        expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(4.5);
      });
    }
    for (const name of ["button-bar", "button-bar-warning", "button-bar-danger"]) {
      it(`${mode}${name} has 4.5:1 text, at rest and under the pointer`, () => {
        const rest = `${mode}button.${name}:not(:disabled)`;
        const { background, color } = ruleColours(css, rest);
        const hover = ruleColours(css, `${rest}:is(:hover, :active)`).background;
        expect(background && color && hover).toBeTruthy();
        for (const bg of [background, hover]) expect(contrastRatio(color, bg)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  // @apply copies every rule of the class it uses, so `html.dark .bg-white { … !important }` also lands
  // on .card and beats .dark's own colours: the green edge of the current question vanished that way.
  it("keeps the dark !important fixes off the looks built with @apply", () => {
    expect(css.match(/html\.dark \.(bg|text|border)-[\w-]+/g) || [], 'write html.dark [class~="bg-white"]').toEqual([]);
  });
});

// frappe-ui's Button wraps its default slot in one truncated block of text, so an icon put there sits
// above the words, not beside them: the "waiting to send" count in the header looked like that.
export function iconsInButtonText(source) {
  const isIcon = (node) => node.type === 1 && (node.tag === "svg" || /^[A-Z]/.test(node.tag));
  const hasText = (node) => node.type === 5 || (node.type === 2 && node.content.trim() !== "") || (node.type === 1 && !isIcon(node) && node.children.some(hasText));
  return templateElements(source)
    .filter((node) => node.tag === "Button" && node.children.some(isIcon) && node.children.some(hasText))
    .map((node) => node.loc.start.line);
}

describe("An icon beside words in a Button", () => {
  it("goes in #prefix or #suffix, or it stacks above the words", () => {
    const found = files.flatMap((file) => iconsInButtonText(fs.readFileSync(file, "utf8")).map((line) => `${path.relative(appDir, file)}:${line}`));
    expect(found).toEqual([]);
  });

  it("is found in the default slot, and left alone in #prefix or on its own", () => {
    const button = (inner) => iconsInButtonText(`<template><Button>${inner}</Button></template>`).length;
    expect(button("<Zap /><span>{{ n }}</span>")).toBe(1);
    expect(button("<svg /> Save")).toBe(1);
    expect(button("<template #prefix><Zap /></template><span>{{ n }}</span>")).toBe(0);
    expect(button("<Zap />")).toBe(0);
  });
});
