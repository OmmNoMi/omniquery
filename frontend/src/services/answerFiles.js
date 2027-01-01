import { db, mine, SYNCED } from "./db";
import { isFileAnswer } from "../utils/fileAnswer";
import { uuidv4 } from "../utils/uuid";

// The photos and signatures of interviews, kept on the device until their interview is sent.

const EXTENSIONS = { "image/webp": "webp", "image/png": "png" };
// after this many refusals a picture waits for someone to press Sync
const MAX_ATTEMPTS = 5;

// Stores a picture at once, so a closed app loses nothing, and returns the answer that names it.
// kind: "photo" or "signature"
export async function saveAnswerFile(blob, { kind }) {
  const file = `${uuidv4()}.${EXTENSIONS[blob.type] || "jpg"}`;
  await db.answer_files.add({ file, kind, blob, status: "pending", attempts: 0, created_at: new Date().toISOString() });
  return { file };
}

// Ties an interview's pictures to it whenever the interview is saved, and drops the ones its answers
// no longer name, such as a photo taken again
export async function claimAnswerFiles(responseUid, responses) {
  const named = Object.values(responses || {}).filter(isFileAnswer).map((answer) => answer.file);
  await db.answer_files
    .where("file")
    .anyOf(named)
    .filter((f) => !f.response_uid)
    .modify({ response_uid: responseUid });
  await db.answer_files
    .where("response_uid")
    .equals(responseUid)
    .filter((f) => !named.includes(f.file))
    .delete();
}

export const deleteAnswerFiles = (responseUid) => db.answer_files.where("response_uid").equals(responseUid).delete();

// The pictures whose interview is on the server. A draft's wait: it may still be answered again.
// `asked`: someone pressed Sync, so the ones the server refused go again too
export async function answerFilesToSend({ asked = false } = {}) {
  const waiting = await db.answer_files
    .where("status")
    .equals("pending")
    .filter((f) => mine(f) && Boolean(f.response_uid) && (asked || (f.attempts || 0) < MAX_ATTEMPTS))
    .toArray();
  const interviews = await db.responses.bulkGet(waiting.map((f) => f.response_uid));
  return waiting.filter((f, i) => interviews[i]?.status === "Submitted" && interviews[i].synced === SYNCED);
}
