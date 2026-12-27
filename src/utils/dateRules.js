// The dates a date question takes, and the one it starts with. A template row's Validation Rules (JSON):
//   {"default": "today", "max": "today"}
// min and max are "today" or a date such as "2026-04-01"; default is "today". "today" is the day on the
// surveyor's device. omniquery/services/answer_comparisons.py refuses a template with any other value,
// when the template is submitted; keep the two in step. The server does not check a Response against them.
import { formatDate } from "@vueuse/core";
import { responseItems } from "./responsePayload";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateQuestion(question) {
  return String(question?.field_type || "").toLowerCase().includes("date");
}

// the surveyor's own day: toISOString() would give yesterday until 5:30 in the morning in India
const today = () => formatDate(new Date(), "YYYY-MM-DD");

function dateOf(rule) {
  if (rule === "today") return today();
  return DATE.test(rule) ? rule : undefined;
}

// the date the question starts with, or undefined
export function startingDate(question) {
  return isDateQuestion(question) && question.validation_rules?.default === "today" ? today() : undefined;
}

// min and max for the date box, so the calendar greys out the other days; a typed date gets past them
export function dateLimits(question) {
  if (!isDateQuestion(question)) return {};
  return { min: dateOf(question.validation_rules?.min), max: dateOf(question.validation_rules?.max) };
}

// The message for a date outside the limits, else "". `__` is useTranslation's.
export function dateError(question, value, __) {
  if (!DATE.test(value)) return "";
  const { min, max } = dateLimits(question);
  const shown = (date) => date.split("-").reverse().join("-");
  if (max && value > max) return max === today() ? __("Choose today or an earlier date") : __("Choose {0} or an earlier date", [shown(max)]);
  if (min && value < min) return min === today() ? __("Choose today or a later date") : __("Choose {0} or a later date", [shown(min)]);
  return "";
}

// The answers the surveyor gave. A date still as the app filled it in is not one, so opening a survey
// and leaving it saves no draft.
export function surveyorAnswers(responses, questions = []) {
  const filled = new Map(questions.map((q) => [q.question_code, startingDate(q)]));
  return responseItems(responses, questions).filter((item) => item.value !== filled.get(item.question_code));
}
