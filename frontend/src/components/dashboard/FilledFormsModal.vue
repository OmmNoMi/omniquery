<template>
  <!-- frappe-ui Dialog: focus trap, focus return, scroll lock and topmost-only Escape (#56) -->
  <Dialog
    :open="isOpen"
    size="4xl"
    bare
    @update:open="(open) => !open && closeModal()"
  >
    <div class="bg-slate-100 dark:bg-slate-950 max-h-[calc(100dvh-6rem)] flex flex-col overflow-hidden select-none">
      <header class="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-3 sm:px-6 flex items-center justify-between gap-3 shrink-0">
        <div class="min-w-0">
          <DialogTitle as="h1" class="text-base-bold text-slate-900 dark:text-white truncate">
            {{ __('On this device') }}
          </DialogTitle>
          <DialogDescription as="p" class="text-xs text-slate-600 dark:text-slate-400 truncate">
            {{ recordCountText(responsesList.length) }}
          </DialogDescription>
        </div>
        <Button variant="ghost" size="md" :icon="X" :label="__('Close')" :title="__('Close')" class="shrink-0" @click="closeModal" />
      </header>

      <p
        v-if="keptForOthers"
        class="px-4 py-2.5 sm:px-6 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs-medium shrink-0"
      >
        {{ keptForOthersText }}
      </p>

      <div class="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 sm:px-6 shrink-0 flex items-center justify-between gap-3 flex-wrap">
        <!-- One Tab stop, arrow keys inside. The choices wrap onto a second line on a phone: a
             hidden-scrollbar strip gave no sign that more sat off to the right -->
        <RadioGroupRoot v-model="activeFilter" :aria-label="__('Show')" class="flex flex-wrap items-center gap-1.5">
          <RadioGroupItem v-for="filter in shownFilters" :key="filter.id" :value="filter.id" as-child>
            <Button v-bind="choiceButtonProps(activeFilter === filter.id)" size="md" class="shrink-0">
              {{ filter.label }} ({{ filter.count }})
            </Button>
          </RadioGroupItem>
        </RadioGroupRoot>

        <div class="flex items-center gap-2 shrink-0">
          <Button
            v-if="countOf('queue') > 0"
            v-bind="primaryButtonProps"
            size="md"
            :iconLeft="Zap"
            :loading="isSyncingLocal"
            :label="isSyncingLocal ? __('Syncing...') : __('Sync Queue')"
            :disabled="!isOnline"
            @click="handleForceSync"
          />
          <Dropdown :options="exportOptions" align="end">
            <Button variant="outline" size="md" :iconRight="ChevronDown" :loading="isExporting" :label="__('Export')" />
          </Dropdown>
        </div>
      </div>

      <main class="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 w-full space-y-5">
        <div v-if="filteredResponses.length === 0" data-no-forms class="card p-12 text-center space-y-2">
          <div class="flex justify-center mb-1"><FileText class="w-10 h-10 text-slate-300 dark:text-slate-600" /></div>
          <h2 class="text-sm-bold sm:text-base-bold text-slate-800 dark:text-slate-200">
            {{ activeFilter === 'all' ? __('No records found in device memory.') : __('No records match the selected filter.') }}
          </h2>
          <p class="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            {{ __('Completed surveys, offline queue submissions, and saved drafts will appear here.') }}
          </p>
        </div>

        <div v-for="group in groupedResponses" :key="group.dateLabel" class="space-y-3">
          <h2 class="flex items-center gap-2 text-sm-bold text-slate-700 dark:text-slate-300 px-1">
            <Calendar class="w-3.5 h-3.5" aria-hidden="true" />
            {{ group.dateLabel }}
          </h2>

          <div class="space-y-2.5">
            <div
              v-for="resp in group.items"
              :key="resp.response_uid"
              class="card p-4 sm:p-5 space-y-3"
            >
              <!-- Top Row: who was interviewed, Status Pill & Time. The response code is in View Answers. -->
              <div class="flex items-start justify-between gap-2 flex-wrap">
                <h3 class="text-sm-bold sm:text-base-bold text-slate-900 dark:text-white leading-snug break-words min-w-0">
                  {{ titleOf(resp) }}
                </h3>

                <div class="flex items-center gap-2 shrink-0">
                  <Badge v-bind="pillProps(statusOf(resp).tone)">{{ statusOf(resp).label }}</Badge>
                  <span class="text-xs text-slate-600 dark:text-slate-400">
                    {{ formatTime(resp.updated_at || resp.created_at) }}
                  </span>
                </div>
              </div>

              <p class="text-xs text-slate-600 dark:text-slate-400">{{ detailsOf(resp) }}</p>

              <div v-if="recordStatus(resp) === 'quarantined'" class="tint-red p-3 text-xs text-rose-900 dark:text-rose-200 space-y-2">
                <p>{{ __(resp.quarantine_reason) || __('Multiple sync failures. Please check survey values before retrying.') }}</p>
                <Button
                  v-bind="primaryButtonProps"
                  size="md"
                  :label="__('Retry Sync')"
                  :disabled="!isOnline"
                  @click="handleRetryQuarantined(resp.wal_id)"
                />
              </div>

              <div class="pt-2.5 border-t border-slate-100 dark:border-slate-700 flex items-center gap-2 flex-wrap">
                <Button
                  v-if="resp.status === 'Draft'"
                  v-bind="primaryButtonProps"
                  size="md"
                  :iconRight="ArrowRight"
                  :label="__('Resume Draft')"
                  @click="resumeSpecificDraft(resp.template_name, resp.response_uid)"
                />
                <Button variant="outline" size="md" :label="__('View Answers')" @click="inspectResponse(resp)" />
                <Button
                  v-if="resp.status === 'Draft'"
                  variant="ghost"
                  size="md"
                  class="ml-auto"
                  :label="__('Discard')"
                  :title="__('Discard draft')"
                  @click="deleteSpecificDraft(resp.response_uid)"
                />
              </div>
            </div>
          </div>
        </div>
      </main>

      <!-- View Answers: a nested Dialog, so Escape closes only it (#56). v-if: one that waits closed on
           the page is hidden from screen readers with the rest when the outer Dialog opens, and stays so -->
      <Dialog
        v-if="selectedInspectResponse"
        :open="true"
        size="xl"
        bare
        @update:open="(open) => !open && (selectedInspectResponse = null)"
      >
          <div class="max-h-[calc(100dvh-6rem)] flex flex-col">
            <div class="px-4 py-3 sm:px-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
              <div class="min-w-0">
                <DialogTitle as="h2" class="text-base-bold text-slate-900 dark:text-white break-words">
                  {{ titleOf(selectedInspectResponse) }}
                </DialogTitle>
                <DialogDescription as="p" class="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {{ surveyOf(selectedInspectResponse) }}
                </DialogDescription>
              </div>
              <Button
                variant="ghost"
                size="md"
                :icon="X"
                :label="__('Close')"
                :title="__('Close')"
                class="shrink-0"
                @click="selectedInspectResponse = null"
              />
            </div>
            <div class="flex-1 min-h-0 overflow-y-auto overscroll-contain">
            <div class="p-4 sm:p-5 space-y-3">
              <dl class="space-y-3">
                <div v-for="row in inspectedAnswers" :key="row.code" v-bind="surveyTextAttrs" class="inset-box p-3 text-left space-y-1">
                  <dt class="text-xs font-semibold text-slate-600 dark:text-slate-300 break-words" :class="{ 'font-mono': !row.known }">
                    <span v-if="row.group" class="block mb-1 font-extrabold">{{ row.group }}</span>
                    {{ row.label }}
                  </dt>
                  <dd
                    v-for="(line, index) in row.lines"
                    :key="index"
                    class="text-xs sm:text-sm sm:font-extrabold font-extrabold text-slate-800 dark:text-slate-100 break-words"
                  >
                    {{ line }}
                  </dd>
                  <dd v-if="row.file"><AnswerPicture :file="row.file" :alt="`${row.lines[0]}: ${row.label}`" /></dd>
                </div>
              </dl>

              <!-- What to quote to a supervisor or support: the record's name on the server -->
              <div class="pt-1 flex items-center justify-between gap-2 text-left">
                <div class="min-w-0 text-xs text-slate-600 dark:text-slate-400">
                  <div>{{ __('Survey response code') }}</div>
                  <code class="font-mono break-all select-all">{{ selectedInspectResponse.response_uid }}</code>
                </div>
                <Button variant="ghost" size="md" class="shrink-0" :iconLeft="Copy" :label="__('Copy code')" @click="copyCode(selectedInspectResponse.response_uid)" />
              </div>
              <Button variant="outline" size="md" :iconLeft="Copy" :label="__('Copy JSON')" @click="copyResponseJson(selectedInspectResponse)" />
            </div>
            </div>
          </div>
      </Dialog>

      <!-- Discard-draft confirm: frappe-ui Dialog renders the title, message and actions -->
      <Dialog
        v-if="draftToDiscard"
        v-bind="discardDialogOptions"
        :open="true"
        @update:open="(open) => !open && (draftToDiscard = null)"
      />
    </div>
  </Dialog>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { Badge, Button, Dialog, Dropdown, toast } from "frappe-ui";
import { DialogDescription, DialogTitle, RadioGroupItem, RadioGroupRoot } from "reka-ui";
import { ArrowRight, Calendar, ChevronDown, Copy, FileText, Trash2, X, Zap } from "lucide-vue-next";
import AnswerPicture from "../common/AnswerPicture.vue";
import { primaryButtonProps } from "../../utils/brandButton";
import { choiceButtonProps } from "../../utils/choiceButton";
import { pillProps } from "../../utils/pill";
import { useTranslation } from "../../composables/useTranslation";
import { useWAL } from "../../composables/useWAL";
import { answerRows } from "../../utils/answerRows";
import { copyText } from "../../utils/copyText";
import { backupJson, downloadCsv, downloadJson, downloadZip } from "../../utils/recordExport";
import { isFromToday, matchesFilter, recordStatus } from "../../utils/recordStatus";
import { resolveResponseTitle } from "../../utils/responseTitle";
import { deleteAnswerFiles } from "../../services/answerFiles";
import { db, audioRecordingsFor, compactLocalStorage, mine } from "../../services/db";

const props = defineProps({
  isOpen: {
    type: Boolean,
    default: false,
  },
  isOnline: {
    type: Boolean,
    default: true,
  },
  templates: {
    type: Array,
    default: () => [],
  },
  initialFilter: {
    type: String,
    default: "all",
  },
});

// drafts-changed: a draft was discarded or storage pruned, so the dashboard re-reads its drafts (#56)
const emit = defineEmits(["close", "sync-all", "resume-draft", "drafts-changed"]);

const { __, dateLocale, surveyText, surveyTextAttrs, getQuestionLabel, getOptionLabel } = useTranslation();
const { forceSyncAll, retryQuarantinedEntry } = useWAL();

function closeModal() {
  emit("close");
}

function recordCountText(count) {
  return count === 1 ? __("1 record") : __("{0} records", [count]);
}

const responsesList = ref([]);
const keptForOthers = ref(0);
const keptForOthersText = computed(() =>
  keptForOthers.value === 1
    ? __("1 unfinished or unsent record from another account is kept on this device. Sign in with that account to see or send it.")
    : __("{0} unfinished or unsent records from another account are kept on this device. Sign in with that account to see or send them.", [keptForOthers.value])
);
const activeFilter = ref("all");
const isSyncingLocal = ref(false);
const isExporting = ref(false);
const selectedInspectResponse = ref(null);
const inspectedSchema = ref(null);
const inspectedAnswers = computed(() =>
  answerRows(inspectedSchema.value, selectedInspectResponse.value?.responses, { __: surveyText, getQuestionLabel, getOptionLabel })
);

async function loadResponses() {
  try {
    // 1. This user's records from db.responses
    const localResponses = await db.responses.filter(mine).toArray();

    // 2. This user's records from db.wal
    const walEntries = await db.wal.filter(mine).toArray();

    // drafts and unsent submissions of whoever else uses this device: counted, never shown
    keptForOthers.value =
      (await db.responses.where("status").equals("Draft").filter((r) => !mine(r)).count()) +
      (await db.wal.filter((entry) => !mine(entry)).count());

    // Map existing response_uids to prevent duplicates and enrich details
    const responseMap = new Map();

    for (const r of localResponses) {
      const tmpl = props.templates.find((t) => (t.name || t.template_name) === r.template_name);
      const responses = r.responses || {};
      const respondentName =
        responses.respondent_name ||
        responses.entrepreneur_name ||
        responses.respondent ||
        responses.beneficiary_name ||
        "";

      const isQueued = r.status === "Queued" || (r.status === "Submitted" && !r.synced);

      responseMap.set(r.response_uid, {
        ...r,
        template_title: tmpl?.title || r.title || r.template_name,
        response_title_format: tmpl?.response_title_format || r.response_title_format || "{respondent_name} - {village_gp} ({enterprise_name})",
        respondentName,
        answerCount: Object.keys(responses).length,
        is_in_queue: isQueued,
        source: "response",
      });
    }

    // Process WAL entries and merge or enrich
    for (const entry of walEntries) {
      let payload = {};
      try {
        payload = JSON.parse(entry.payload_json || "{}");
      } catch (e) {
        // a corrupt entry is still listed, with no answers, so it can be seen and retried
      }

      const key = payload.idempotency_key || entry.wal_id;
      const tmpl = props.templates.find((t) => (t.name || t.template_name) === payload.survey_template);

      const walResponses = (payload.items || []).reduce((acc, it) => {
        if (it.question_code) {
          acc[it.question_code] = it.value !== undefined ? it.value : it.value_text || it.value_numeric || it.value_json;
        }
        return acc;
      }, {});

      const respondentName =
        payload.respondent ||
        walResponses.respondent_name ||
        walResponses.entrepreneur_name ||
        walResponses.respondent ||
        "";

      const isQueued = entry.status === "pending";

      if (responseMap.has(key)) {
        const existing = responseMap.get(key);
        existing.in_wal_queue = true;
        existing.wal_id = entry.wal_id;
        existing.wal_status = entry.status;
        existing.wal_attempts = entry.attempts || 0;
        existing.quarantine_reason = entry.quarantine_reason || entry.last_error;
        if (entry.status === "synced") {
          existing.synced = true;
          existing.is_in_queue = false;
        } else if (entry.status === "pending") {
          existing.synced = false;
          existing.is_in_queue = true;
        } else if (entry.status === "quarantined") {
          existing.synced = false;
          existing.is_in_queue = false;
          existing.is_quarantined = true;
          existing.status = "Needs Review";
        }
      } else {
        responseMap.set(key, {
          response_uid: key,
          wal_id: entry.wal_id,
          template_name: payload.survey_template || "Survey",
          template_title: tmpl?.title || payload.survey_template || "Survey",
          responses: walResponses,
          respondentName,
          status: entry.status === "synced" ? "Submitted" : (entry.status === "quarantined" ? "Needs Review" : "Queued"),
          synced: entry.status === "synced",
          is_in_queue: isQueued,
          is_quarantined: entry.status === "quarantined",
          quarantine_reason: entry.quarantine_reason || entry.last_error,
          wal_status: entry.status,
          wal_attempts: entry.attempts || 0,
          created_at: payload.captured_at_local || entry.timestamp,
          updated_at: entry.timestamp,
          answerCount: (payload.items || []).length || Object.keys(walResponses).length,
          source: "wal",
        });
      }
    }

    // Merge and sort in memory by updated_at descending
    const merged = Array.from(responseMap.values());
    merged.sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));

    responsesList.value = merged;
  } catch (e) {
    console.warn("Failed to load responses in modal:", e);
    responsesList.value = [];
  }
}

async function handleForceSync() {
  if (isSyncingLocal.value) return;
  isSyncingLocal.value = true;
  try {
    const summary = await forceSyncAll();
    await loadResponses();
    const failed = summary.failed || summary.walErrors > 0 || summary.filesWaiting > 0;
    toast[failed ? "error" : "success"](summary.message || __("Sync completed!"));
    emit("sync-all");
  } catch (e) {
    toast.error(__("Sync failed: {0}", [e.message || e]));
  } finally {
    isSyncingLocal.value = false;
  }
}

async function handleRetryQuarantined(walId) {
  if (!walId) return;
  isSyncingLocal.value = true;
  try {
    await retryQuarantinedEntry(walId);
    await loadResponses();
    emit("sync-all");
  } catch (e) {
    toast.error(__("Sync failed: {0}", [e.message || e]));
  } finally {
    isSyncingLocal.value = false;
  }
}

function resumeSpecificDraft(templateName, draftId) {
  emit("resume-draft", templateName, draftId);
  emit("close");
}

const draftToDiscard = ref(null);
const discardDialogOptions = computed(() => ({
  title: __("Discard saved draft?"),
  message: __("This draft will be removed from this device. This cannot be undone."),
  size: "sm",
  actions: [
    { label: __("Discard draft"), variant: "solid", theme: "red", onClick: confirmDiscardDraft },
    { label: __("Keep draft"), onClick: ({ close }) => close() },
  ],
}));

function deleteSpecificDraft(responseUid) {
  draftToDiscard.value = responseUid;
}

async function confirmDiscardDraft({ close }) {
  const responseUid = draftToDiscard.value;
  close();
  if (!responseUid) return;
  try {
    await db.responses.delete(responseUid);
    await audioRecordingsFor(responseUid).delete(); // its recordings go with it (#37)
    await deleteAnswerFiles(responseUid);
    await loadResponses();
    emit("drafts-changed");
  } catch (e) {
    toast.error(__("Could not discard the draft: {0}", [e.message || e]));
  }
}

watch(
  () => props.isOpen,
  (val) => {
    if (val) {
      if (props.initialFilter) {
        activeFilter.value = props.initialFilter;
      }
      loadResponses();
    }
  },
  { immediate: true }
);

watch(
  () => props.initialFilter,
  (newVal) => {
    if (newVal) {
      activeFilter.value = newVal;
    }
  }
);

const countOf = (filter) => responsesList.value.filter((r) => matchesFilter(r, filter)).length;

// Every filter: the choices above the list, and the ids the dashboard's tiles open it with. A state's
// `label` and `tone` are also its pill.
const FILTERS = computed(() => [
  { id: "all", label: __("All") },
  { id: "today", label: __("Today") },
  { id: "drafts", label: __("Drafts"), tone: "blue" },
  { id: "queue", label: __("In Queue"), tone: "amber" },
  { id: "quarantined", label: __("Needs Review"), tone: "red" },
  { id: "synced", label: __("Synced"), tone: "green" },
]);

// an empty filter is left out, unless it is the one the user is on
const shownFilters = computed(() =>
  FILTERS.value
    .map((filter) => ({ ...filter, count: countOf(filter.id) }))
    .filter(({ id, count }) => count > 0 || id === "all" || id === activeFilter.value)
);

const filteredResponses = computed(() => responsesList.value.filter((r) => matchesFilter(r, activeFilter.value)));

const groupedResponses = computed(() => {
  const groups = new Map();
  const yesterday = new Date(Date.now() - 86400000).toDateString();

  for (const r of filteredResponses.value) {
    const d = new Date(r.updated_at || r.created_at || Date.now());
    const dateKey = d.toDateString();

    let dateLabel = d.toLocaleDateString(dateLocale.value, {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    if (isFromToday(r)) {
      dateLabel = `${__("Today")} · ${dateLabel}`;
    } else if (dateKey === yesterday) {
      dateLabel = `${__("Yesterday")} · ${dateLabel}`;
    }

    if (!groups.has(dateKey)) {
      groups.set(dateKey, { dateLabel, items: [] });
    }
    groups.get(dateKey).items.push(r);
  }

  return Array.from(groups.values());
});

function statusOf(resp) {
  const { label, tone } = FILTERS.value.find((f) => f.id === recordStatus(resp));
  return { tone, label: resp.status === "Draft" ? `${__("Draft")} (${resp.progress_percent || 0}%)` : label };
}

function formatTime(isoStr) {
  if (!isoStr) return "";
  try {
    return new Date(isoStr).toLocaleTimeString(dateLocale.value, { hour: "2-digit", minute: "2-digit" });
  } catch (e) {
    return "";
  }
}

const surveyOf = (resp) => resp.template_title || resp.template_name;

// the name a person knows a record by; its response code is for the server and support
const titleOf = (resp) => resolveResponseTitle(resp.responses, resp.response_title_format, surveyOf(resp));

// which survey (unless the heading already is), how many answers, and any failed uploads
function detailsOf(resp) {
  const answers = resp.answerCount === 1 ? __("1 answer") : __("{0} answers", [resp.answerCount]);
  const attempts = resp.wal_attempts > 0 && !resp.synced && __("Upload attempts: {0}", [resp.wal_attempts]);
  return [titleOf(resp) !== surveyOf(resp) && surveyOf(resp), answers, attempts].filter(Boolean).join(" · ");
}

async function copy(text, copiedMessage) {
  try {
    await copyText(text);
    toast.success(copiedMessage);
  } catch (e) {
    toast.error(__("Could not copy: {0}", [e.message || e]));
  }
}

const copyCode = (code) => copy(code, __("Response code copied"));
const copyResponseJson = (resp) => copy(JSON.stringify(resp, null, 2), __("Copied"));

async function exportWith(save) {
  isExporting.value = true;
  try {
    await save(responsesList.value);
  } catch (e) {
    toast.error(__("Export failed: {0}", [e.message || e]));
  } finally {
    isExporting.value = false;
  }
}

const exportOptions = computed(() => [
  ...[
    { label: __("ZIP Archive"), onClick: () => exportWith(downloadZip) },
    { label: __("Spreadsheet (CSV)"), onClick: () => exportWith(downloadCsv) },
    { label: __("JSON Backup"), onClick: () => exportWith(downloadJson) },
    { label: __("Copy All JSON"), onClick: async () => copy(await backupJson(responsesList.value), __("Copied")) },
  ].map((option) => ({ ...option, disabled: responsesList.value.length === 0 })),
  {
    label: __("Prune Old Synced Data"),
    description: __("Removes synced forms older than 30 days"),
    icon: Trash2,
    onClick: handleCompactStorage,
  },
]);

async function inspectResponse(resp) {
  // without the survey on this device the answers still show, under their codes
  const cached = await db.templates.get(resp.template_name || "").catch(() => null);
  inspectedSchema.value = cached?.schema || null;
  selectedInspectResponse.value = resp;
}

async function handleCompactStorage() {
  const pruned = await compactLocalStorage(30);
  await loadResponses();
  emit("drafts-changed");
  toast.success(
    pruned > 0
      ? __("Cleaned up {0} old synced responses to free local storage", [pruned])
      : __("Storage already compact. Zero old records required cleanup.")
  );
}
</script>
