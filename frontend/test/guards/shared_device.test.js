import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { getSourceFiles } from "./sourceFiles";

// Surveyors share phones, so a read that lists or counts saved interviews keeps to the signed-in
// user's own with db.js `mine`. A read by one record's ID is not a list and is not checked.
const srcDir = path.resolve(__dirname, "../../src");
const CHAIN = /\bdb\.(?:responses|wal|audio_recordings|answer_files)\b[^;]*?\.(?:toArray|count|primaryKeys|sortBy|each|first|last)\(/g;

export const unscopedReads = (source) =>
  [...source.matchAll(CHAIN)].filter(([chain]) => !/\bmine\b/.test(chain)).map((m) => source.slice(0, m.index).split("\n").length);

describe("Static Architectural Guard: saved interviews are read per user", () => {
  it("every list of saved interviews in src uses mine", () => {
    const hits = getSourceFiles(srcDir)
      .filter((file) => !file.endsWith(path.join("services", "db.js")))
      .flatMap((file) => unscopedReads(fs.readFileSync(file, "utf-8")).map((line) => `${path.relative(srcDir, file)}:${line}`));
    expect(hits, `Add .filter(mine) from src/services/db.js:\n${hits.join("\n")}`).toEqual([]);
  });

  it("catches an unscoped list, and lets a scoped one and a read by ID through", () => {
    expect(unscopedReads(`await db.wal.toArray();`)).toEqual([1]);
    expect(unscopedReads(`db.responses\n  .where("status")\n  .equals("Draft")\n  .count()`)).toEqual([1]);
    expect(unscopedReads(`db.responses.filter(mine).toArray(); db.responses.get(id); db.templates.toArray();`)).toEqual([]);
  });
});
