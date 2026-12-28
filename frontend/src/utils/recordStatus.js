// The state of one record in the Filled Forms dialog, worked out once: the pill on its card, the
// filters and their counts, and the exported totals all read it, so they cannot disagree.
export function recordStatus(record) {
  if (record.status === "Draft") return "drafts";
  if (record.is_quarantined || record.wal_status === "quarantined") return "quarantined";
  return record.is_in_queue || !record.synced ? "queue" : "synced";
}

const dayOf = (record) => new Date(record.updated_at || record.created_at || Date.now()).toDateString();

export const isFromToday = (record) => dayOf(record) === new Date().toDateString();

// Whether a record is listed under a filter: a state above, "today" (submitted today) or "all"
export function matchesFilter(record, filter) {
  if (filter === "all") return true;
  const status = recordStatus(record);
  return filter === "today" ? status !== "drafts" && isFromToday(record) : status === filter;
}
