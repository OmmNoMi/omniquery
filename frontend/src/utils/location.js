// A question that records where the interview happens (#27, #132). The doctype's own choices are the
// field type "GPS Location" and the control "GPS Capture"; "Geolocation" and "GPS" are older names.
const LOCATION_FIELD_TYPES = ["GPS Location", "Geolocation"];
const LOCATION_CONTROLS = ["GPS Capture", "GPS"];

export function isLocationQuestion(question) {
  return LOCATION_FIELD_TYPES.includes(question?.field_type) || LOCATION_CONTROLS.includes(question?.control_variant);
}

// 0 is a real coordinate
export const isFix = (value) => typeof value?.latitude === "number" && typeof value?.longitude === "number";

// 26.9124, 75.7873
export const formatFix = (value) => (isFix(value) ? `${value.latitude.toFixed(4)}, ${value.longitude.toFixed(4)}` : String(value ?? ""));

// the first location answered in an interview: a resumed draft has its answer but no new fix
export function answeredFix(questions = [], responses = {}) {
  return questions.filter(isLocationQuestion).map((q) => responses[q.question_code]).find(isFix) || null;
}
