import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { getSourceFiles } from "./sourceFiles";

// Desk loads a DocType's script as one piece, so one syntax error silently takes the whole form
// script away: every button and check it adds. Nothing else in the build reads these files.
const deskDir = path.resolve(__dirname, "../../../omniquery/omniquery");
const files = getSourceFiles(deskDir, [".js"]);

describe("Static Architectural Guard: every Desk script parses", () => {
  it("finds the Desk scripts", () => expect(files.length).toBeGreaterThan(5));

  for (const file of files) {
    it(path.relative(deskDir, file), () => {
      expect(() => new Function(fs.readFileSync(file, "utf-8"))).not.toThrow();
    });
  }
});
