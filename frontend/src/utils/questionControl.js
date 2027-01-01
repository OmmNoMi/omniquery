import { choiceOptions, hasOptions } from "./cascadingOptions";
import { isDateQuestion } from "./dateRules";
import { isLocationQuestion } from "./location";
import { isPhoneQuestion } from "./phone";
import { markText as __ } from "./text";

// Which control a question is answered with, and how that control is set up. This is the one place
// that decides it: QuestionField draws what it says, on a card, in a group's row and in a matrix cell.
// A new question type is a new kind here and its control in QuestionField.

// Keep in step with NUMBER_FIELD_TYPES in omniquery/services/answer_comparisons.py
const NUMBER_TYPES = ["Integer", "Decimal", "Currency (INR)", "Int", "Float", "Number"];
const WHOLE_NUMBER_TYPES = ["Integer", "Int"];
const GRID_VARIANTS = ["radio", "buttons", "grid", "chips"];
const LIST_VARIANTS = ["combobox", "dropdown"];

// a dependent question's choices are kept by parent answer, not as a list
const listed = (question) => (Array.isArray(question.options) ? question.options : []);
const lower = (value) => String(value || "").toLowerCase();

// Yes/No is two choices, not a switch: a switch has no way to say "not answered yet"
function isYesNo(question) {
  const type = lower(question.field_type);
  if (lower(question.control_variant) === "switch" || type === "check") return true;
  const options = listed(question).map(lower);
  return type === "select" && options.length === 2 && options.includes("yes") && options.includes("no");
}

function isRange(question) {
  const variant = lower(question.control_variant);
  return (
    variant === "range" ||
    variant === "slider" ||
    lower(question.field_type).includes("range") ||
    lower(question.question_code) === "years_of_shg_membership"
  );
}

const isRating = (question) => lower(question.control_variant) === "rating" || lower(question.field_type).startsWith("rating");

// Money is what the template says is money. Older templates say it only in the label ("Rent (Rs.)"),
// so a plain text or number question is read by its label, unless that is about years, an age or a role.
function isCurrency(question) {
  const type = lower(question.field_type);
  if (lower(question.control_variant) === "currency" || type === "currency" || type === "currency (inr)") return true;
  if (hasOptions(question.options) || !(["", "text", "data"].includes(type) || NUMBER_TYPES.includes(question.field_type))) return false;
  const label = lower(question.label_en);
  const words = `${label} ${lower(question.question_code)}`.split(/[^a-z]+/);
  if (words.some((word) => ["year", "years", "age", "ages", "role", "roles"].includes(word))) return false;
  return /\b(rupees?|inr|rs\.?)\b/.test(label) || label.includes("₹");
}

const isYear = (question) => question.control_variant === "Year" || question.temporal_granularity === "Year";

function isMultiple(question) {
  const label = lower(question.label_en || question.label);
  const type = lower(question.field_type);
  const variant = lower(question.control_variant);
  return (
    lower(question.field_category).includes("multi") ||
    label.includes("multi-select") ||
    label.includes("multiselect") ||
    [type, variant].some((name) => name.includes("multi") || name.includes("checkbox"))
  );
}

// The first that fits is the question's kind
const KINDS = [
  ["photo", (question) => question.field_type === "Photo Upload"],
  ["signature", (question) => question.field_type === "Digital Signature"],
  ["choice", isYesNo],
  ["range", isRange],
  ["rating", isRating],
  ["currency", isCurrency],
  ["year", isYear],
  ["choice", (question) => question.field_type === "Select" || hasOptions(question.options)],
  ["location", isLocationQuestion],
  ["number", (question) => NUMBER_TYPES.includes(question.field_type)],
  ["date", isDateQuestion],
  ["time", (question) => question.field_type === "Time"],
  ["longtext", (question) => question.field_type === "Long Text"],
  ["phone", isPhoneQuestion],
];

// What a required question left empty asks for, for errorText (#23); any other kind is "enter"
const ACTIONS = { range: "choose", rating: "choose", choice: "choose", year: "choose", date: "choose", time: "choose", location: "location", phone: "phone", photo: "photo", signature: "signature" };

export function questionControl(question) {
  const kind = KINDS.find(([, fits]) => fits(question))?.[0] || "text";
  return {
    kind,
    action: ACTIONS[kind] || "enter",
    yesNo: kind === "choice" && isYesNo(question),
    multiple: kind === "choice" && isMultiple(question),
    standsAlone: kind === "choice" ? [question.validation_rules?.stands_alone ?? []].flat() : [],
    wholeNumber: WHOLE_NUMBER_TYPES.includes(question.field_type),
    ...(kind === "number" && unitOf(question)),
    ...(kind === "range" && { range: rangeOf(question) }),
  };
}

// The answer after a tick: a choice that stands alone, such as "None", takes the others with it, and any
// other choice takes it away.
export function keepStandingAlone(standsAlone, before, after) {
  if (!standsAlone?.length || !Array.isArray(after)) return after;
  const ticked = after.filter((value) => ![before].flat().includes(value));
  if (!ticked.length) return after;
  const alone = ticked.find((value) => standsAlone.includes(value));
  return alone === undefined ? after.filter((value) => !standsAlone.includes(value)) : [alone];
}

// A matrix column's control. Its type is named outright, so nothing is worked out from its label.
export function columnControl(column) {
  return { kind: ["number", "currency", "select"].includes(column.type) ? column.type : "text", wholeNumber: true };
}

// A question's unit is set in its validation rules, as min, max and step are
function unitOf({ validation_rules: rules }) {
  return { unit: typeof rules?.unit === "string" ? rules.unit.trim() : "", unitTranslations: rules?.unit_translations };
}

// an older range without a unit falls back to its label
function rangeOf(question) {
  const rules = question.validation_rules || {};
  const numbers = listed(question).map(Number).filter((number) => !isNaN(number));
  const label = lower(question.label_en);
  const { unit, unitTranslations } = unitOf(question);
  return {
    min: Number(rules.min ?? 0),
    max: Number(rules.max ?? (numbers.length ? Math.max(...numbers) : 7)),
    step: Number(rules.step ?? 1),
    unit: unit || (label.includes("year") ? __("Years") : label.includes("month") ? __("Months") : ""),
    unitTranslations,
  };
}

// The choices a question offers, labelled in the survey's language: __ is
// useTranslation's surveyText. A dependent question (Block
// under District) offers only the parent answer's choices (#24).
export function controlOptions({ __, getOptionLabel }, control, question, parentValue) {
  if (control.kind === "year") {
    const current = new Date().getFullYear();
    return [0, 1, 2, 3, 4].map((ago) => ({ value: current - ago, label: String(current - ago) }));
  }
  if (control.yesNo && !hasOptions(question.options)) {
    return [
      { value: true, label: __("Yes") },
      { value: false, label: __("No") },
    ];
  }
  return choiceOptions(question, parentValue).map((option) => ({ value: option.value, label: getOptionLabel(option) }));
}

// Buttons ("grid") or a dropdown ("combobox"), as the template asks; "" leaves it to the number of choices
export function templateDisplayMode(question, { byType = false } = {}) {
  const variant = lower(question.control_variant);
  const type = byType ? lower(question.field_type) : "";
  if (LIST_VARIANTS.includes(variant) || type.includes("dropdown")) return "combobox";
  if (GRID_VARIANTS.includes(variant) || type.includes("radio")) return "grid";
  return "";
}

export const displayModeForCount = (count) => (count > 25 ? "combobox" : "grid");

// The kind of answer a question takes, as Question Settings names it
export function controlTypeLabel(__, control) {
  if (control.yesNo) return __("Yes / No");
  if (control.kind === "choice") return control.multiple ? __("Multi-select") : __("Select");
  const names = {
    range: __("Slider"),
    rating: __("Rating"),
    currency: __("Currency"),
    year: __("Year"),
    location: __("GPS"),
    phone: __("Phone"),
    date: __("Date"),
    time: __("Time"),
    number: __("Number"),
    photo: __("Photo"),
    signature: __("Signature"),
  };
  return names[control.kind] || __("Text");
}
