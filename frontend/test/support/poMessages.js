import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const file = resolve(process.cwd(), "../omniquery/locale/hi.po");

// omniquery/locale/hi.po as { [msgid]: msgstr }, as the page hands it to the app. A fuzzy entry is
// left out, as Frappe leaves it out of the compiled file.
export function hindiMessages() {
  const messages = {};
  for (const entry of readFileSync(file, "utf8").split(/\n\n+/)) {
    if (/^#,.*\bfuzzy\b/m.test(entry)) continue;
    const text = (key) => {
      const [, lines] = entry.match(new RegExp(`^${key} ((?:".*"\\n?)+)`, "m")) || [];
      return (lines || "").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)).join("");
    };
    if (text("msgid") && text("msgstr")) messages[text("msgid")] = text("msgstr");
  }
  return messages;
}
