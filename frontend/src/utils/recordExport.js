import JSZip from "jszip";
import { db, mine } from "../services/db";
import { csvCell } from "./csv";
import { matchesFilter } from "./recordStatus";

// The files a surveyor can save from Filled Forms, to hand unsent work to a supervisor.

const surveyor = () => (window.frappe && window.frappe.user) || "Administrator";
const fileDate = () => new Date().toISOString().slice(0, 10);
const json = (value) => JSON.stringify(value, null, 2);
const count = (records, filter) => records.filter((r) => matchesFilter(r, filter)).length;

// Through a blob, not a data: address, which ends at the first # in an answer
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function backupJson(records) {
  return json({
    backup_version: "2.0",
    exported_at: new Date().toISOString(),
    device_user: surveyor(),
    summary: {
      total_records: records.length,
      in_queue_count: count(records, "queue"),
      drafts_count: count(records, "drafts"),
      synced_count: count(records, "synced"),
    },
    records,
    raw_wal_queue: await db.wal.filter(mine).toArray().catch(() => []),
    raw_responses_db: await db.responses.filter(mine).toArray().catch(() => []),
  });
}

export function recordsCsv(records) {
  const rows = records.map((r) => [
    `"${r.response_uid}"`,
    csvCell(r.template_title || r.template_name),
    `"${r.status || "Submitted"}"`,
    r.synced ? "Yes" : "No",
    r.is_in_queue ? "Yes" : "No",
    `"${r.updated_at || r.created_at || ""}"`,
    csvCell(r.respondentName),
    r.answerCount || 0,
    csvCell(JSON.stringify(r.responses || {})),
  ]);
  const header = ["Response UID", "Template", "Status", "Synced", "In Queue", "Date", "Respondent", "Answers Count", "Raw Answers JSON"];
  return [header, ...rows].map((row) => row.join(",")).join("\n");
}

export async function downloadJson(records) {
  download(new Blob([await backupJson(records)], { type: "application/json" }), `OmniQuery_Full_Backup_${fileDate()}.json`);
}

// the byte order mark tells Excel the text is UTF-8, so Hindi answers open as Hindi
export function downloadCsv(records) {
  download(new Blob(["\uFEFF", recordsCsv(records)], { type: "text/csv;charset=utf-8" }), `OmniQuery_Responses_${fileDate()}.csv`);
}

export async function downloadZip(records) {
  const zip = new JSZip();
  const counts = {
    total: records.length,
    in_queue: count(records, "queue"),
    drafts: count(records, "drafts"),
    synced: count(records, "synced"),
  };
  zip.file(
    "manifest.json",
    json({
      package_title: "OmniQuery Field Data Recovery & Archive",
      exported_at: new Date().toISOString(),
      surveyor: surveyor(),
      counts,
    })
  );
  zip.file("all_records.json", await backupJson(records));
  zip.file("records_summary.csv", recordsCsv(records));

  const surveys = zip.folder("individual_surveys");
  for (const r of records) surveys.file(`${r.response_uid}.json`, json(r));

  try {
    const recordings = (await db.audio_recordings.filter(mine).toArray()).filter((r) => r.blob && r.response_uid);
    const media = recordings.length ? zip.folder("media") : null;
    for (const rec of recordings) {
      const ext = (rec.mime_type || "").includes("mp4") ? "mp4" : "webm";
      // file_name names a later part of the same interview apart from the first (#37)
      media.file(rec.file_name || `interview_${rec.response_uid}.${ext}`, rec.blob);
    }
  } catch (e) {
    console.warn("Could not bundle audio blobs into ZIP:", e);
  }

  try {
    const pictures = (await db.answer_files.filter(mine).toArray()).filter((f) => f.blob && f.response_uid);
    // under the name its answer gives, so a picture can be matched to its question
    for (const picture of pictures) zip.file(`media/${picture.file}`, picture.blob);
  } catch (e) {
    console.warn("Could not bundle the photos and signatures into ZIP:", e);
  }

  zip.file(
    "README.txt",
    `============================================================
OMNIQUERY EMERGENCY FIELD RECOVERY ARCHIVE
============================================================
Exported: ${new Date().toLocaleString()}
Surveyor: ${surveyor()}
Total Records: ${counts.total} (In Queue: ${counts.in_queue}, Drafts: ${counts.drafts}, Synced: ${counts.synced})

ARCHIVE LAYOUT:
- manifest.json: Metadata and verification totals
- all_records.json: Complete raw and parsed IndexedDB snapshot
- records_summary.csv: Tabular data for Excel / Google Sheets
- individual_surveys/: Standalone JSON files for each survey response
- media/: Interview audio recordings (.webm / .mp4), photos and signatures (.webp / .jpg), named as in the answers

RECOVERY NOTE:
Transfer this ZIP file to your study supervisor or operations lead.
Individual JSON files can be ingested directly into the OmniQuery backend.
`
  );
  download(await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), `OmniQuery_Recovery_Archive_${fileDate()}.zip`);
}
