// The characters a spreadsheet takes as the start of a formula, as in frappe/utils/csvutils.py
const FORMULA_START = /^[=+\-@\t\r]/;

// One quoted CSV cell. Typed text never runs as a formula: a leading single quote keeps it text.
export function csvCell(value) {
  const text = String(value ?? "");
  return `"${(FORMULA_START.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
}
