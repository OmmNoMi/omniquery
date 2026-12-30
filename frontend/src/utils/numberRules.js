// The lowest and highest number a question takes: "min" and "max" in its Validation Rules. The author sets
// them as Lowest Answer and Highest Answer (omniquery/services/question_rules.py).
const NUMBER_TYPES = ["integer", "decimal", "currency", "currency (inr)", "range (slider)"];

const numberOf = (value) => (value === null || value === undefined || value === "" || typeof value === "object" ? NaN : Number(value));

export function numberLimits(question) {
  if (!NUMBER_TYPES.includes(String(question?.field_type || "").toLowerCase())) return {};
  const [min, max] = [question.validation_rules?.min, question.validation_rules?.max].map(numberOf);
  return { ...(Number.isNaN(min) ? {} : { min }), ...(Number.isNaN(max) ? {} : { max }) };
}

// The message for a number outside the limits, else "". `__` is useTranslation's.
export function numberError(question, value, __) {
  const [{ min, max }, number] = [numberLimits(question), numberOf(value)];
  if (!(number < min) && !(number > max)) return "";
  if (min !== undefined && max !== undefined) return __("Enter a number from {0} to {1}", [min, max]);
  return min !== undefined ? __("Enter {0} or more", [min]) : __("Enter {0} or less", [max]);
}

// The limits in words, for Question Settings
export function limitsInWords({ validation_rules: rules }, __) {
  const parts = [["min", __("Lowest")], ["max", __("Highest")]].filter(([key]) => rules?.[key] !== undefined);
  return parts.map(([key, name]) => `${name}: ${rules[key] === "today" ? __("Today") : rules[key]}`).join(", ") || null;
}
