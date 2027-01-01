import { beforeEach, describe, expect, it, vi } from "vitest";

// The pictures an interview's answers name: kept on the device, sent after the interview.
let upload;
const sent = [];
vi.mock("frappe-ui", async (importOriginal) => ({
  ...(await importOriginal()),
  call: vi.fn(async (method, args) => {
    sent.push(method.split(".").at(-1));
    if (method.endsWith("batch_push")) return { results: args.submissions.map((s) => ({ idempotency_key: s.idempotency_key, status: "SUCCESS" })) };
    return method.endsWith("upload_answer_file") ? upload(args) : {};
  }),
}));

import { compactLocalStorage, db, NOT_SYNCED, SYNCED } from "../../services/db";
import { claimAnswerFiles, saveAnswerFile } from "../../services/answerFiles";
import { createWAL } from "../useWAL";

const picture = (type = "image/webp") => new Blob(["picture"], { type });
const interview = (uid, responses, more = {}) => db.responses.put({ response_uid: uid, template_name: "T", status: "Submitted", synced: SYNCED, responses, created_at: "2027-01-01", updated_at: new Date().toISOString(), ...more });
const names = async () => (await db.answer_files.toArray()).map((f) => f.file).sort();
async function taken(uid, more) {
  const answer = await saveAnswerFile(picture(), { kind: "photo" });
  await interview(uid, { photo: answer }, more);
  await claimAnswerFiles(uid, { photo: answer });
  return answer.file;
}

beforeEach(async () => {
  await Promise.all([db.wal.clear(), db.responses.clear(), db.audio_recordings.clear(), db.answer_files.clear()]);
  sent.length = 0;
  upload = vi.fn(async ({ file_name }) => ({ status: "SUCCESS", file_url: `/private/files/${file_name}` }));
});

describe("pictures on the device", () => {
  it("names a file after its kind of picture", async () => {
    expect((await saveAnswerFile(picture("image/jpeg"), { kind: "photo" })).file).toMatch(/\.jpg$/);
    expect((await saveAnswerFile(picture("image/png"), { kind: "signature" })).file).toMatch(/\.png$/);
  });

  it("drops the photo that was taken again, and only this interview's", async () => {
    const other = await taken("R2");
    const first = await saveAnswerFile(picture(), { kind: "photo" });
    await claimAnswerFiles("R1", { photo: first });
    const second = await saveAnswerFile(picture(), { kind: "photo" });
    await claimAnswerFiles("R1", { photo: second });
    expect(await names()).toEqual([other, second.file].sort());
  });

  it("keeps an old interview until its photo is sent", async () => {
    const old = { updated_at: "2026-01-01" };
    const waiting = await taken("R1", old);
    const done = await taken("R2", old);
    await db.answer_files.update(done, { status: "synced" });
    await compactLocalStorage(30);
    expect(await names()).toEqual([waiting]);
    expect(await db.responses.toCollection().primaryKeys()).toEqual(["R1"]);
  });

  it("clears a picture no interview took up, after a day", async () => {
    const fresh = await saveAnswerFile(picture(), { kind: "photo" });
    await db.answer_files.add({ file: "stray.webp", kind: "photo", blob: picture(), status: "pending", created_at: "2026-01-01" });
    await compactLocalStorage(30);
    expect(await names()).toEqual([fresh.file]);
  });
});

describe("sending pictures", () => {
  it("sends the photo after its interview, in the same pass", async () => {
    const wal = createWAL();
    const file = await taken("R1", { synced: NOT_SYNCED });
    await wal.queueWAL("OmniQuery Response", { idempotency_key: "R1", items: [] }, false);
    await wal.syncWAL();
    expect(sent.filter((m) => m !== "get_logged_user")).toEqual(["batch_push", "upload_answer_file"]);
    expect(upload).toHaveBeenCalledWith({ response_name: "R1", file_name: file, file_base64: expect.stringMatching(/^data:/) });
    expect(await db.answer_files.get(file)).toMatchObject({ status: "synced", file_url: `/private/files/${file}` });
  });

  it("keeps a draft's photo until the interview is submitted", async () => {
    await taken("R1", { status: "Draft" });
    await createWAL().syncWAL();
    expect(upload).not.toHaveBeenCalled();
  });

  it("counts a photo that did not go, so the 15 second loop tries again, and says so on Sync", async () => {
    upload.mockRejectedValue(Object.assign(new Error("down"), { status: 503 }));
    const wal = createWAL();
    const file = await taken("R1");
    for (let i = 0; i < 7; i++) await wal.syncWAL({ asked: true });
    expect(wal.unsentFileCount.value).toBe(1);
    expect(upload).toHaveBeenCalledTimes(7);
    const summary = await wal.forceSyncAll();
    expect(summary.filesWaiting).toBe(1);
    // the sentence names the number, in whichever language the app is in
    expect(summary.message).toContain("1");
    upload.mockResolvedValue({ status: "SUCCESS", file_url: "/private/files/x.webp" });
    await wal.syncWAL({ asked: true });
    expect(wal.unsentFileCount.value).toBe(0);
    expect((await db.answer_files.get(file)).status).toBe("synced");
  });

  it("stops asking by itself for a photo the server refuses, until someone presses Sync", async () => {
    upload.mockRejectedValue(Object.assign(new Error("refused"), { status: 417 }));
    const wal = createWAL();
    await taken("R1");
    for (let i = 0; i < 7; i++) await wal.syncWAL();
    expect(upload).toHaveBeenCalledTimes(5);
    expect(wal.unsentFileCount.value).toBe(0);
    await wal.forceSyncAll();
    expect(upload).toHaveBeenCalledTimes(6);
  });
});
