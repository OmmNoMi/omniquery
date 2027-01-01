import Dexie from "dexie";
import { deviceUser } from "../composables/useSession";

export const db = new Dexie("OmniQueryDB_v2");

db.version(1).stores({
  templates: "template_name, title, project, modified",
  responses: "response_uid, template_name, status, created_at, synced",
  wal: "wal_id, entity_type, operation, status, timestamp, attempts",
  respondents: "respondent_uid, primary_name, respondent_type, phone_hash, village_city, district",
});

db.version(2).stores({
  templates: "template_name, title, project, modified",
  responses: "response_uid, template_name, status, created_at, updated_at, synced",
  wal: "wal_id, entity_type, operation, status, timestamp, attempts",
  respondents: "respondent_uid, primary_name, respondent_type, phone_hash, village_city, district",
});

db.version(3).stores({
  templates: "template_name, title, project, modified",
  responses: "response_uid, template_name, status, created_at, updated_at, synced",
  wal: "wal_id, entity_type, operation, status, timestamp, attempts",
  respondents: "respondent_uid, primary_name, respondent_type, phone_hash, village_city, district",
  audio_recordings: "response_uid, status, created_at",
});

// IndexedDB cannot index a boolean, so a response's `synced` is stored as 0 or 1: only then does
// where("synced").equals(SYNCED) find it. Version 4 rewrites the true/false that older builds wrote.
// test/guards/synced_encoding.test.js keeps a boolean from being written again.
export const SYNCED = 1;
export const NOT_SYNCED = 0;

db.version(4)
  .stores({
    templates: "template_name, title, project, modified",
    responses: "response_uid, template_name, status, created_at, updated_at, synced",
    wal: "wal_id, entity_type, operation, status, timestamp, attempts",
    respondents: "respondent_uid, primary_name, respondent_type, phone_hash, village_city, district",
    audio_recordings: "response_uid, status, created_at",
  })
  .upgrade((tx) =>
    tx
      .table("responses")
      .toCollection()
      .modify((r) => {
        r.synced = r.synced === true || r.synced === SYNCED ? SYNCED : NOT_SYNCED;
      })
  );

// The photos and signatures the answers name; the other tables stay as they are
db.version(5).stores({ answer_files: "file, response_uid, status, created_at" });

// Surveyors share phones, so every interview, queued submission and recording names its owner, the user
// who saved it first. It is no index, so it needs no new version. A Guest's row, or one from before rows
// had an owner, goes to the first signed-in user who saves it; nobody else's row changes hands.
const hasOwner = (row) => !!row.owner && row.owner !== "Guest";
const ownerOf = (row) => (hasOwner(row) ? row.owner : deviceUser() || row.owner);

// Whose interview this is, for the submission and recordings that belong to it: they go with their
// interview even when someone else signed in before it was finished. Undefined when it was never saved.
export const interviewOwner = async (responseUid) => (await db.responses.get(responseUid))?.owner;

// Whether a row is the current user's to see and send. Every list of these tables is filtered with it
// (test/guards/shared_device.test.js).
export const mine = (row) => !hasOwner(row) || row.owner === deviceUser();

for (const table of [db.responses, db.wal, db.audio_recordings, db.answer_files]) {
  table.hook("creating", (key, row) => {
    const owner = ownerOf(row);
    if (owner) row.owner = owner;
  });
  // The draft save and the submit both write the whole row with put(), which Dexie runs through this
  // hook when the row exists. The row keeps its owner and the created_at of its first save (#34).
  table.hook("updating", (mods, key, row) => ({
    owner: ownerOf(row),
    ...("created_at" in mods && row.created_at ? { created_at: row.created_at } : {}),
  }));
}

// A response's recordings. The first is keyed by the response's ID. A draft left mid-recording and
// recorded again after resuming adds parts keyed "<ID>~2", "<ID>~3", each naming its response (#37)
export const recordingResponse = (rec) => rec.response_name || rec.response_uid;
export const recordingKey = (responseUid, part) => (part > 1 ? `${responseUid}~${part}` : responseUid);

export function audioRecordingsFor(responseUid) {
  return db.audio_recordings
    .where("response_uid")
    .startsWith(responseUid)
    .filter((rec) => recordingResponse(rec) === responseUid);
}

if (typeof window !== "undefined" && window.indexedDB) {
  try {
    window.indexedDB.deleteDatabase("OmniQueryDB");
  } catch (e) {
    // Legacy database cleanup fallback
  }
}

/**
 * Prunes synced responses older than `retentionDays` (default 30 days) to prevent
 * storage bloat on field devices, while preserving pending WAL items, unsynced drafts,
 * audio recordings, and interviews whose photos or signatures are still to be sent.
 */
export async function compactLocalStorage(retentionDays = 30) {
  try {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);
    const cutoffIso = cutoffDate.toISOString();

    // a picture taken for an answer that was never saved
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await db.answer_files
      .where("created_at")
      .below(yesterday)
      .filter((f) => !f.response_uid)
      .delete();
    const unsent = new Set((await db.answer_files.where("status").equals("pending").toArray()).map((f) => f.response_uid));

    // submitted interviews only: a synced draft is still the surveyor's work in progress
    const oldSyncedResponses = await db.responses
      .where("status")
      .equals("Submitted")
      .and((r) => r.synced === SYNCED && !unsent.has(r.response_uid) && r.updated_at && r.updated_at < cutoffIso)
      .toArray();

    if (oldSyncedResponses.length > 0) {
      const uidsToDelete = oldSyncedResponses.map((r) => r.response_uid);
      await db.responses.bulkDelete(uidsToDelete);
      // Clean up corresponding synced audio recordings
      await db.audio_recordings
        .where("status")
        .equals("synced")
        .filter((a) => uidsToDelete.includes(recordingResponse(a)))
        .delete();
      await db.answer_files.where("response_uid").anyOf(uidsToDelete).delete();
      return uidsToDelete.length;
    }
    return 0;
  } catch (err) {
    console.warn("Storage compaction skipped:", err);
    return 0;
  }
}
