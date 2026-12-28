import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getSourceFiles } from "./sourceFiles.js";

// A ref on a frappe-ui component holds the component, not its element (#117), and calling focus() on
// it throws. Until 0.1 Button exposed its <button> as rootRef; 1.x exposes nothing, so rootRef is
// undefined and `?.focus()` on it silently does nothing. Read the element with VueUse's
// unrefElement(), where it is focused, compared or scrolled.
const BROKEN = [
  { pattern: /\$el\b/, why: "use unrefElement() from @vueuse/core" },
  { pattern: /\brootRef\b/, why: "frappe-ui 1.x exposes no rootRef; use unrefElement() from @vueuse/core" },
];

const appRoot = path.resolve(__dirname, "../..");

function brokenElementRefs(roots, base) {
  return getSourceFiles(roots).flatMap((file) =>
    fs
      .readFileSync(file, "utf-8")
      .split("\n")
      .flatMap((line, i) =>
        BROKEN.filter(({ pattern }) => pattern.test(line)).map(
          ({ why }) => `${path.relative(base, file)}:${i + 1}: ${why}`,
        ),
      ),
  );
}

describe("Static Architectural Guard: a component ref is read for its element at use (#117)", () => {
  it("has no $el and no rootRef in the PWA", () => {
    expect(brokenElementRefs([path.join(appRoot, "src")], appRoot)).toEqual([]);
  });

  it("catches both broken forms, but not unrefElement() on the component", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "element-ref-mutant-"));
    try {
      fs.writeFileSync(
        path.join(dir, "Card.vue"),
        [
          `<Button :ref="(el) => { if (el) refs[i] = el.$el || el; }" />`,
          `const focusIt = (i) => refs.value[i]?.rootRef?.focus();`,
          `<Button :ref="(el) => { if (el) refs[i] = el; }" />`,
          `const focusIt = (i) => unrefElement(refs.value[i])?.focus();`,
        ].join("\n"),
      );
      fs.writeFileSync(path.join(dir, "Card.spec.js"), `wrapper.vm.$el.focus();`);
      expect(brokenElementRefs([dir], dir)).toEqual([
        "Card.vue:1: use unrefElement() from @vueuse/core",
        "Card.vue:2: frappe-ui 1.x exposes no rootRef; use unrefElement() from @vueuse/core",
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
