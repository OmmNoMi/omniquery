// The look of a question's card in each of its states, for every kind of question. The first state that
// is true wins. The colours are in src/styles/main.css.
export const QUESTION_CARD_CLASS =
  "question-card focus:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3";

export function questionCardClass({ notApplicable, error, focused, completed } = {}) {
  let state = "question-card-idle";
  if (notApplicable) state = "question-card-not-applicable";
  else if (error) state = "question-card-error";
  else if (focused) state = "question-card-focused card-current";
  else if (completed) state = "question-card-completed";
  return [QUESTION_CARD_CLASS, state];
}
