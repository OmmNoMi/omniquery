// What a matrix question's grid is made of, read by its card and by View Answers, so an answer is
// shown under the same row and column names it was given under. The grid is the survey's wording, so
// __ is useTranslation's surveyText.
import { markText } from "./text";

const lowerCode = (question) => (question.question_code || "").toLowerCase();

// a choice is stored as it stands here and translated where it is shown
const INVOLVEMENT = ((__) => [__("Regular"), __("Occasional"), __("Only respondent"), __("Not relevant")])(markText);

function rowHeader(code, __) {
  if (code.includes("turnover") || code.includes("season")) return __("Season");
  if (code.includes("involvement") || code.includes("activity")) return __("Activity");
  if (code.includes("capital")) return __("Capital Source");
  return __("Category / Row");
}

function rowsOf(question, code, __) {
  if (code.includes("turnover") || code.includes("season")) {
    return [
      { id: "peak", label: __("Peak season") },
      { id: "average", label: __("Average") },
      { id: "lean", label: __("Lean") },
    ];
  }
  if (code.includes("involvement") || code.includes("activity")) {
    return [
      { id: "procurement", label: __("Raw Material Procurement") },
      { id: "production", label: __("Production / Processing") },
      { id: "selling", label: __("Selling / Marketing") },
      { id: "records", label: __("Record Keeping / Accounting") },
    ];
  }
  // a template's own rows and columns are shown in the survey's language (#165)
  if (question.rows && Array.isArray(question.rows)) {
    return question.rows.map((row) => ({ ...row, label: __(row.label) }));
  }
  return [
    { id: "item_1", label: __("Item 1") },
    { id: "item_2", label: __("Item 2") },
    { id: "item_3", label: __("Item 3") },
  ];
}

function columnsOf(question, code, __) {
  if (code.includes("turnover") || code.includes("season")) {
    return [
      { key: "duration_months", label: __("Duration in months (count)"), type: "number", placeholder: "0" },
      { key: "monthly_sales", label: __("Monthly sales"), type: "currency", placeholder: "0" },
      { key: "monthly_profit", label: __("Monthly income profit (Net profit)"), type: "currency", placeholder: "0" },
    ];
  }
  if (code.includes("involvement") || code.includes("activity")) {
    return [
      {
        key: "involvement",
        label: __("Involvement"),
        type: "select",
        options: INVOLVEMENT,
      },
      { key: "family_count", label: __("Family members involved #"), type: "number", placeholder: "0" },
      { key: "hired_count", label: __("Hired help #"), type: "number", placeholder: "0" },
    ];
  }
  if (question.columns && Array.isArray(question.columns)) {
    return question.columns.map((col) => ({ ...col, label: __(col.label) }));
  }
  return [
    { key: "col_1", label: __("Quantity / Count"), type: "number", placeholder: "0" },
    { key: "col_2", label: __("Amount (₹)"), type: "currency", placeholder: "0" },
  ];
}

// repeats: the whole grid is answered once per year or enterprise (4D), for turnover or when configured
export function matrixLayout(question, __ = (text) => text) {
  const code = lowerCode(question);
  return {
    rowHeader: rowHeader(code, __),
    rows: rowsOf(question, code, __),
    columns: columnsOf(question, code, __),
    repeats: code.includes("turnover") || question.enable_4d === true,
  };
}

// the key a cell's answer is stored under; instance is the year or enterprise of a grid that repeats
export const matrixCellKey = (rowId, colKey, instance) => (instance ? `${instance}__` : "") + `${rowId}__${colKey}`;
