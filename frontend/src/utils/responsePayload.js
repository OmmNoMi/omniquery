/**
 * The response body the server's sync_draft and batch_push read, built in one place for the
 * in-flight draft sync, the background draft sync and the submit queue.
 *
 * It carries no surveyor: the server takes who did the survey from the session (#35).
 * gps is useGPS's gpsReport: { latitude, longitude, accuracy, status }.
 */
import { byQuestionCode } from "./cascadingOptions";
import { answeredFix, isFix } from "./location";

const holdsValues = (value) => Array.isArray(value) || Object.prototype.toString.call(value) === "[object Object]";

/** A value the surveyor gave: 0 and false count, a blank string or a table of blank cells does not. */
export const isAnswered = (value) =>
  holdsValues(value) ? Object.values(value).some(isAnswered) : value !== undefined && value !== null && String(value).trim() !== "";

export function responseItems(responses = {}, questions = []) {
  const byCode = byQuestionCode(questions);
  return Object.entries(responses || {})
    .filter(([, value]) => isAnswered(value))
    .map(([code, value]) => {
      const q = byCode.get(code);
      return { question_code: code, question_label: q ? q.label_en || q.label || code : code, value };
    });
}

export function buildResponsePayload({ template, responses = {}, responseId, gps = null, capturedAt = new Date().toISOString() }) {
  // a resumed draft has its location as an answer, with no new fix from this session
  const answered = isFix(gps) ? null : answeredFix(template.questions, responses);
  if (answered) gps = { ...answered, status: "Captured" };
  return {
    idempotency_key: responseId,
    survey_template: template.name || template.template_name,
    template_version: template.version || 1,
    respondent: responses.respondent_name || responses.entrepreneur_name || "",
    captured_at_local: capturedAt,
    // 0 is a real coordinate; the server decides from gps_status whether these are a fix (#27)
    gps_latitude: gps?.latitude ?? null,
    gps_longitude: gps?.longitude ?? null,
    gps_accuracy: gps?.accuracy ?? null,
    gps_status: gps?.status ?? null,
    items: responseItems(responses, template.questions || []),
  };
}

/** sync_draft answers REJECTED or ALREADY_SUBMITTED as ordinary results; only SUCCESS stored the draft. */
export const draftStored = (res) => res?.status === "SUCCESS";
