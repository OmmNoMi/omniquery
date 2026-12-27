import { describe, it, expect } from "vitest";
import { csvCell } from "../csv";

describe("csvCell", () => {
  it("keeps typed text from running as a formula in a spreadsheet", () => {
    for (const start of ["=", "+", "-", "@", "\t", "\r"]) expect(csvCell(`${start}1+1`)).toBe(`"'${start}1+1"`);
  });

  it("quotes any other value as it is", () => {
    expect(csvCell('Asha "Didi", Pune')).toBe('"Asha ""Didi"", Pune"');
    expect(csvCell("a=b")).toBe('"a=b"');
    expect(csvCell(undefined)).toBe('""');
  });
});
