// A saved interview as a person reads it back: every answer under its question, in the survey's order.
import { answerChoice, byQuestionCode } from "./cascadingOptions";
import { isFileAnswer } from "./fileAnswer";
import { formatFix, isFix } from "./location";
import { matrixCellKey, matrixLayout } from "./matrixLayout";
import { inDisplayOrder, isMatrixQuestion, layoutQuestions } from "./questionLayout";
import { isAnswered } from "./responsePayload";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// One line per filled row of a grid, its year or enterprise first when the grid repeats. A cell of a
// row or column the survey no longer has stands under its own key, so no answer is left out.
function gridLines(question, value, __) {
  const { rows, columns, repeats } = matrixLayout(question, __);
  const cells = new Map(Object.entries(value).filter(([, cell]) => isAnswered(cell)));
  const instances = repeats ? [...new Set([...cells.keys()].map((key) => key.split("__").slice(0, -2).join("__")))] : [""];
  const lines = [];
  for (const instance of instances) {
    for (const row of rows) {
      const filled = [];
      for (const col of columns) {
        const key = matrixCellKey(row.id, col.key, instance);
        if (!cells.has(key)) continue;
        filled.push(`${col.label}: ${col.type === "select" ? __(cells.get(key)) : cells.get(key)}`);
        cells.delete(key);
      }
      if (filled.length) lines.push(`${instance ? `${instance}, ` : ""}${row.label} – ${filled.join(", ")}`);
    }
  }
  return [...lines, ...[...cells].map(([key, cell]) => `${key}: ${cell}`)];
}

// An answer's lines: one for most questions, one per choice or filled grid row; none when it is blank
export function answerLines(question, value, { __, getOptionLabel }) {
  if (Array.isArray(value)) return value.flatMap((one) => answerLines(question, one, { __, getOptionLabel }));
  if (isFix(value)) return [formatFix(value)];
  if (isFileAnswer(value)) return [question?.field_type === "Digital Signature" ? __("Signature") : __("Photo")];
  if (isObject(value)) return gridLines(isMatrixQuestion(question) ? question : { rows: [], columns: [] }, value, __);
  if (!isAnswered(value)) return [];
  if (typeof value === "boolean") return [value ? __("Yes") : __("No")];
  return [getOptionLabel(answerChoice(question, value))];
}

// [{ code, label, group, lines, known, file }] for the answered questions. group is the heading of a run of lettered
// questions ("a. Online"), on the first of them, unless the row above already says it. An answer whose
// question the survey on this device does not have comes last, under its code. file is a photo's or signature's. translate is
// useTranslation's { getQuestionLabel, getOptionLabel } and, as __, its surveyText.
export function answerRows(schema, responses, translate) {
  const { sections = [], questions = [] } = inDisplayOrder(schema) || {};
  const placed = (sections || []).map((section) => (questions || []).filter((q) => q.section_code === section.section_code));
  const byCode = byQuestionCode(questions);
  const rows = [];
  const left = new Set(Object.keys(responses || {}));

  function add(code, group = "") {
    if (!left.delete(code)) return false;
    const question = byCode.get(code);
    const lines = answerLines(question, responses[code], translate);
    if (!lines.length) return false;
    const above = rows[rows.length - 1]?.label;
    rows.push({ code, label: question ? translate.getQuestionLabel(question) : code, group: group === above ? "" : group, lines, known: Boolean(question), file: isFileAnswer(responses[code]) ? responses[code].file : "" });
    return true;
  }

  for (const item of placed.flatMap((section) => layoutQuestions(section, translate))) {
    let heading = item.type === "group" ? item.title : "";
    for (const question of item.questions || [item.question]) {
      if (add(question.question_code, heading)) heading = "";
    }
  }
  for (const code of [...left]) add(code);
  return rows;
}
