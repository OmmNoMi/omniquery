import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import colors from "tailwindcss/colors";
import { contrastRatio } from "./contrast";
import { classTokens as tokens, elementClasses, getSourceFiles, namedImports, templateElements } from "./sourceFiles";

// Focus rings (#43). Keyboard users must always see where focus is.
// - frappe-ui components (Button, TextInput, ...) draw their own focus ring, so their class prop
//   carries no ring or outline classes. On TextInput the class lands on the wrapper <div>, so no
//   focus: class does anything there.
// - Any other element that removes the outline (outline-none) brings a 2px focus-visible ring in
//   frappe-ui's ring colour, ring-outline-gray-3, so every ring in the app is one colour.
// - src/styles/main.css re-points that frappe-ui token, and every --focus-outline-* token
//   frappe-ui's components draw with, on :focus-visible to one colour with 3:1 contrast on the app's
//   light and dark surfaces: frappe-ui's own values are under 2:1.
// Elements are read with Vue's own template compiler, so each element's classes are checked together.

const appDir = path.resolve(__dirname, "../..");
const rel = (file) => path.relative(appDir, file);

const REMOVES_OUTLINE = (t) => /(^|:)outline-none$/.test(t);
const RING_OR_OUTLINE = (t) => /^(dark:)?(focus|focus-visible):(ring|outline)/.test(t) || REMOVES_OUTLINE(t);
const ANY_FOCUS = (t) => /^(dark:)?(focus|focus-visible):/.test(t) || REMOVES_OUTLINE(t);
const RING_WIDTH = (t) => /^focus-visible:ring(-[2-8])?$/.test(t);
const RING_TOKEN = "focus-visible:ring-outline-gray-3";
const FAINT_RING = (t) => /^(dark:)?(focus|focus-visible):ring-(1|0|.+\/\d+)$/.test(t);

// problems with one element's class tokens; `component` is the frappe-ui export name, if it is one
export function focusProblems(classTokens, { component = null } = {}) {
  if (component) {
    const own = classTokens.filter(component === "TextInput" ? ANY_FOCUS : RING_OR_OUTLINE);
    return own.length ? [`frappe-ui ${component} draws its own focus ring; drop ${own.join(" ")}`] : [];
  }
  const problems = [];
  const faint = classTokens.filter(FAINT_RING);
  if (faint.length) problems.push(`faint ring ${faint.join(" ")}`);
  if (classTokens.some(REMOVES_OUTLINE) && !(classTokens.some(RING_WIDTH) && classTokens.includes(RING_TOKEN)))
    problems.push(`removes the outline without focus-visible:ring-2 ${RING_TOKEN}`);
  return problems;
}

export function vueFocusViolations(source) {
  const frappeUi = namedImports(source, "frappe-ui");
  return templateElements(source).flatMap((node) =>
    focusProblems(tokens(elementClasses(node)), { component: frappeUi.get(node.tag) }).map(
      (problem) => `line ${node.loc.start.line} <${node.tag}>: ${problem}`,
    ),
  );
}

// .js files build class strings in code: check each string literal on its own
const STRING_LITERAL = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;

export function jsFocusViolations(source) {
  return [...source.matchAll(STRING_LITERAL)].flatMap((m) =>
    focusProblems(tokens(m[2])).map((problem) => `"${m[2].slice(0, 60)}": ${problem}`),
  );
}

// the colour main.css gives a frappe-ui ring token on :focus-visible, or null; an outline token also
// needs the 2px solid line
export function focusRingColour(css, token = "--outline-gray-3") {
  const rule = css.match(/(?:^|\n)\s*:focus-visible\s*\{([^}]*)\}/)?.[1] || "";
  const line = token.startsWith("--focus-outline-") ? "2px solid " : "";
  const m = rule.match(new RegExp(`${token}:\\s*${line}theme\\(\\s*["']colors\\.([a-z]+)\\.(\\d+)["']\\s*\\)`));
  return m ? colors[m[1]]?.[m[2]] || null : null;
}

// the outline tokens frappe-ui's own components draw their rings with: focus-ring, focus-ring-red, ...
function frappeUiRingTokens() {
  const sources = getSourceFiles(path.join(appDir, "node_modules/frappe-ui/src/components"), [".vue", ".ts"]).map((file) => fs.readFileSync(file, "utf8"));
  const colours = sources.flatMap((source) => [...source.matchAll(/:focus-ring(?:-([a-z]+))?\b/g)].map((m) => m[1] || "default"));
  return [...new Set(["default", ...colours])].sort().map((name) => `--focus-outline-${name}`);
}

// surfaces a focused element sits on: white and slate cards, the light page, the dark page and cards
const SURFACES = { white: "#ffffff", "light page": "#f1f5f9", "slate-50": "#f8fafc", "dark page": "#0b1120", "dark card": "#1e293b", "slate-900": "#0f172a" };

describe("Focus rings (#43)", () => {
  const files = getSourceFiles(path.join(appDir, "src"));

  it("found source files in src/", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("keeps focus classes off frappe-ui components and gives other outline-less elements the shared ring", () => {
    const hits = files.flatMap((file) => {
      const source = fs.readFileSync(file, "utf8");
      const found = file.endsWith(".vue") ? vueFocusViolations(source) : jsFocusViolations(source);
      return found.map((hit) => `${rel(file)}: ${hit}`);
    });
    expect(hits, `Focus ring problems:\n${hits.join("\n")}`).toEqual([]);
  });

  it("re-points frappe-ui's ring token to a colour with 3:1 contrast on every surface", () => {
    const colour = focusRingColour(fs.readFileSync(path.join(appDir, "src/styles/main.css"), "utf8"));
    expect(colour, "src/styles/main.css sets --outline-gray-3 on :focus-visible").toMatch(/^#[0-9a-f]{6}$/i);
    const weak = Object.entries(SURFACES)
      .map(([name, bg]) => [name, contrastRatio(colour, bg)])
      .filter(([, ratio]) => ratio < 3)
      .map(([name, ratio]) => `${name}: ${ratio.toFixed(2)}:1`);
    expect(weak, `focus ring ${colour} is under 3:1 on:\n${weak.join("\n")}`).toEqual([]);
  });

  it("gives every ring frappe-ui 1.x draws itself that same colour", () => {
    const css = fs.readFileSync(path.join(appDir, "src/styles/main.css"), "utf8");
    const tokens = frappeUiRingTokens();
    expect(tokens).toEqual(expect.arrayContaining(["--focus-outline-default", "--focus-outline-red"]));
    const missing = (source) => tokens.filter((token) => focusRingColour(source, token) !== focusRingColour(source));
    expect(missing(css), "set these on :focus-visible in src/styles/main.css").toEqual([]);
    expect(missing(css.replace("--focus-outline-red: 2px", "--focus-outline-red: 1px"))).toEqual(["--focus-outline-red"]);
  });

  // frappe-ui 1.x text fields only darken their border on focus
  it("gives text fields the ring back, over the forms plugin's transparent outline", () => {
    const css = fs.readFileSync(path.join(appDir, "src/styles/main.css"), "utf8");
    expect(css).toMatch(/:is\(input:not\(\[type="checkbox"\], \[type="radio"\]\), textarea, select\):focus-visible\s*\{\s*outline: var\(--focus-outline-default\);/);
  });

  // frappe-ui Tabs draws no focus ring of its own (#17), so main.css gives its tabs and panel one
  it("rings frappe-ui Tabs' tabs and panel in the shared token", () => {
    const css = fs.readFileSync(path.join(appDir, "src/styles/main.css"), "utf8");
    for (const role of ["tab", "tabpanel"]) {
      const rule = css.match(new RegExp(`\\[role="${role}"\\]:focus-visible\\s*\\{([^}]*)\\}`));
      expect(rule?.[1], `main.css rings [role="${role}"]:focus-visible`).toMatch(/outline:\s*2px solid var\(--outline-gray-3\)/);
    }
  });

  it("measures contrast the WCAG way and reads the token from CSS", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#c7c7c7", "#ffffff")).toBeLessThan(3); // frappe-ui's own ring colour
    expect(focusRingColour(`:focus-visible {\n  --outline-gray-3: theme("colors.emerald.600");\n}`)).toBe(colors.emerald[600]);
    expect(focusRingColour(`.x:focus-visible { --outline-gray-3: theme("colors.emerald.600"); }`)).toBeNull();
  });

  it("checks each element on its own, whatever its line layout", () => {
    const sfc = (template, script = "") => `<template>${template}</template><script setup>${script}</script>`;
    const ring = `focus-visible:ring-2 ${RING_TOKEN}`;
    // the ring of a neighbouring element does not count
    expect(vueFocusViolations(sfc(`<div><span class="outline-none"></span><span class="${ring}"></span></div>`))).toHaveLength(1);
    // a ring split over lines and across :class still counts
    expect(vueFocusViolations(sfc(`<div\n class="outline-none"\n\n\n\n :class="['focus-visible:ring-2',\n\n\n '${RING_TOKEN}']"></div>`))).toEqual([]);
    // another ring colour, a 1px ring or a translucent colour fail
    expect(vueFocusViolations(sfc(`<div class="focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"></div>`))).toHaveLength(1);
    expect(vueFocusViolations(sfc(`<div class="focus:outline-none focus-visible:ring-1 ${RING_TOKEN}"></div>`))).toHaveLength(2);
    expect(vueFocusViolations(sfc(`<div class="${ring} focus-visible:ring-emerald-500/30"></div>`))).toHaveLength(1);
    // frappe-ui components keep ring and outline classes off their class prop, under any local name
    const ui = `import { Button, TextInput as Field } from "frappe-ui";`;
    expect(vueFocusViolations(sfc(`<Button class="focus-visible:ring-2"></Button><Button class="outline-none"></Button>`, ui))).toHaveLength(2);
    expect(vueFocusViolations(sfc(`<Button class="bg-emerald-600 focus:bg-emerald-700"></Button>`, ui))).toEqual([]);
    // on TextInput every focus: class is dead, because the class lands on the wrapper
    expect(vueFocusViolations(sfc(`<Field class="focus:border-emerald-500"/>`, ui))).toHaveLength(1);
    // inside v-if branches too
    expect(vueFocusViolations(sfc(`<div v-if="a" class="outline-none"></div><div v-else></div>`))).toHaveLength(1);
    // .js class strings
    expect(jsFocusViolations(`const c = "p-2 focus:outline-none";`)).toHaveLength(1);
    expect(jsFocusViolations(`const c = "p-2 outline-none ${ring}";`)).toEqual([]);
  });
});
