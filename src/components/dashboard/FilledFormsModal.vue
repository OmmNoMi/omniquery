<template>
  <!-- frappe-ui Dialog: focus trap, focus return, scroll lock and topmost-only Escape (#56) -->
  <Dialog
    :modelValue="isOpen"
    :options="{ size: '4xl' }"
    @update:modelValue="(open) => !open && closeModal()"
  >
    <template #body>
    <div class="bg-slate-100 dark:bg-slate-950 max-h-[calc(100dvh-6rem)] flex flex-col overflow-hidden select-none">
      <!-- 1. Full-Page Top App Bar -->
      <header class="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-3 sm:px-6 flex items-center justify-between gap-3 shrink-0 shadow-xs">
        <div class="flex items-center gap-3 min-w-0">
          <Button
            @click="closeModal"
            class="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0"
            :title="__('Return to Dashboard')"
          >
            <span>←</span>
            <span>{{ __('Back') }}</span>
          </Button>

          <div class="min-w-0">
            <DialogTitle as="h1" class="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
              {{ __('On this device') }}
            </DialogTitle>
            <DialogDescription as="p" class="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {{ recordCountText(responsesList.length) }}
            </DialogDescription>
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <span
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border select-none"
            :class="isOnline ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300' : 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'"
          >
            <span class="w-2 h-2 rounded-full" :class="isOnline ? 'bg-emerald-500' : 'bg-amber-500'" />
            <span class="text-xs">{{ isOnline ? __('Online') : __('Offline') }}</span>
          </span>

          <Button
            @click="closeModal"
            class="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 flex items-center justify-center font-bold text-sm transition cursor-pointer"
            :title="__('Close')"
            :aria-label="__('Close')"
            :label="__('Close')"
          >
            <X class="w-4 h-4" />
          </Button>
        </div>
      </header>

      <!-- 2. Live Sync Feedback Toast Banner -->
      <div
        v-if="syncFeedbackMessage"
        role="status"
        class="px-4 py-2.5 bg-emerald-600 text-white text-xs font-bold flex items-center justify-between gap-2 shrink-0 animate-fade-in shadow-xs"
      >
        <div class="flex items-center gap-2">
          <Zap class="w-4 h-4" />
          <span>{{ syncFeedbackMessage }}</span>
        </div>
        <Button
          @click="syncFeedbackMessage = ''"
          class="text-xs opacity-80 hover:opacity-100 cursor-pointer"
          :title="__('Dismiss')"
          :aria-label="__('Dismiss')"
          :label="__('Dismiss')"
        >
          <X class="w-4 h-4" />
        </Button>
      </div>

      <p
        v-if="keptForOthers"
        class="px-4 py-2.5 sm:px-6 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-medium shrink-0"
      >
        {{ keptForOthersText }}
      </p>

      <!-- 3. Clean, Single-Row Toolbar (No Duplicate Badges, Compact Export Dropdown) -->
      <div class="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 sm:px-6 shrink-0 flex items-center justify-between gap-3 flex-wrap">
        <!-- Filter chips wrap onto a second line on a phone: a hidden-scrollbar strip gave no sign
             that more chips sat off to the right -->
        <div class="flex flex-wrap items-center gap-1.5 text-xs font-semibold py-0.5">
          <Button
            @click="activeFilter = 'all'"
            class="px-3 py-1.5 rounded-lg transition whitespace-nowrap cursor-pointer"
            :class="activeFilter === 'all' ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-bold shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'"
          >
            {{ __('All') }} ({{ responsesList.length }})
          </Button>
          <Button
            v-if="draftsCount > 0"
            @click="activeFilter = 'drafts'"
            class="px-3 py-1.5 rounded-lg transition whitespace-nowrap cursor-pointer"
            :class="activeFilter === 'drafts' ? 'bg-blue-600 text-white font-bold shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'"
          >
            {{ __('Drafts') }} ({{ draftsCount }})
          </Button>
          <Button
            v-if="queuedCount > 0"
            @click="activeFilter = 'queue'"
            class="px-3 py-1.5 rounded-lg transition whitespace-nowrap cursor-pointer"
            :class="activeFilter === 'queue' ? 'bg-amber-600 text-white font-bold shadow-xs' : 'bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 hover:bg-amber-100'"
          >
            {{ __('In Queue') }} ({{ queuedCount }})
          </Button>
          <Button
            v-if="quarantinedCount > 0"
            @click="activeFilter = 'quarantined'"
            class="px-3 py-1.5 rounded-lg transition whitespace-nowrap cursor-pointer"
            :class="activeFilter === 'quarantined' ? 'bg-rose-600 text-white font-bold shadow-xs' : 'bg-rose-50 dark:bg-rose-950/60 text-rose-900 dark:text-rose-200 hover:bg-rose-100'"
          >
            {{ __('Needs Review') }} ({{ quarantinedCount }})
          </Button>
          <Button
            v-if="syncedCount > 0"
            @click="activeFilter = 'synced'"
            class="px-3 py-1.5 rounded-lg transition whitespace-nowrap cursor-pointer"
            :class="activeFilter === 'synced' ? 'bg-emerald-600 text-white font-bold shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'"
          >
            {{ __('Synced') }} ({{ syncedCount }})
          </Button>
        </div>

        <!-- Clean Action Controls -->
        <div class="flex items-center gap-2 shrink-0">
          <Button
            v-if="queuedCount > 0"
            @click="handleForceSync"
            :disabled="isSyncingLocal || !isOnline"
            class="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
          >
            <span v-if="isSyncingLocal" class="animate-spin inline-block w-3 h-3 border-2 border-white border-t-transparent rounded-full" />
            <Zap v-else class="w-3.5 h-3.5" />
            <span>{{ isSyncingLocal ? __('Syncing...') : __('Sync Queue') }}</span>
          </Button>

          <!-- Consolidated Export Dropdown -->
          <div class="relative">
            <Button
              @click.stop="isExportMenuOpen = !isExportMenuOpen"
              class="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition flex items-center gap-1.5 shadow-2xs cursor-pointer select-none active:scale-95"
            >
              <span>{{ __('Export') }}</span>
              <ChevronDown class="w-3.5 h-3.5 text-slate-400" />
            </Button>

            <div
              v-if="isExportMenuOpen"
              @click.stop
              class="absolute right-0 top-full mt-1.5 w-48 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl p-1.5 space-y-1 z-50 text-xs font-semibold animate-fade-in"
            >
              <Button
                @click="exportToZip(); isExportMenuOpen = false"
                :disabled="isExportingZip || responsesList.length === 0"
                class="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer disabled:opacity-40"
              >
                <span>{{ isExportingZip ? __('Compressing...') : __('ZIP Archive') }}</span>
              </Button>
              <Button
                @click="exportToCsv(); isExportMenuOpen = false"
                :disabled="responsesList.length === 0"
                class="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer disabled:opacity-40"
              >
                <span>{{ __('Spreadsheet (CSV)') }}</span>
              </Button>
              <Button
                @click="exportToJson(); isExportMenuOpen = false"
                :disabled="responsesList.length === 0"
                class="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer disabled:opacity-40"
              >
                <span>{{ __('JSON Backup') }}</span>
              </Button>
              <Button
                @click="copyFullBackupJson(); isExportMenuOpen = false"
                :disabled="responsesList.length === 0"
                class="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer border-t border-slate-100 dark:border-slate-800 pt-2 disabled:opacity-40 text-emerald-700 dark:text-emerald-400"
              >
                <span>{{ hasCopiedAll ? __('Copied!') : __('Copy All JSON') }}</span>
              </Button>
              <Button
                @click="handleCompactStorage(); isExportMenuOpen = false"
                class="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer border-t border-slate-100 dark:border-slate-800 pt-2 text-slate-600 dark:text-slate-400"
                :title="__('Safely prune synced responses older than 30 days to free device storage')"
              >
                <Trash2 class="w-3.5 h-3.5 text-slate-400" />
                <span>{{ __('Prune Old Synced Data') }}</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      <!-- 4. Scrollable Full-Page List of Cards -->
      <main class="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 w-full space-y-5">
        <!-- Empty State -->
        <div v-if="filteredResponses.length === 0" class="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-2">
          <div class="flex justify-center mb-1"><FileText class="w-10 h-10 text-slate-300 dark:text-slate-600" /></div>
          <h3 class="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-200">
            {{ activeFilter === 'all' ? __('No records found in device memory.') : __('No records match the selected filter.') }}
          </h3>
          <p class="text-xs text-slate-500 max-w-md mx-auto">
            {{ __('Completed surveys, offline queue submissions, and saved drafts will appear here with full cross-verification.') }}
          </p>
        </div>

        <!-- Grouped by Date Sections -->
        <div v-for="group in groupedResponses" :key="group.dateLabel" class="space-y-3">
          <!-- Date Section Header -->
          <div class="flex items-center gap-2 text-xs font-extrabold text-slate-500 dark:text-slate-400 uppercase tracking-wider px-1">
            <Calendar class="w-3.5 h-3.5" />
            <span>{{ group.dateLabel }}</span>
            <span class="text-[10px] font-normal lowercase">({{ recordCountText(group.items.length) }})</span>
          </div>

          <!-- Response Cards in Date Group -->
          <div class="space-y-2.5">
            <div
              v-for="resp in group.items"
              :key="resp.response_uid"
              class="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 shadow-2xs space-y-3 transition"
            >
              <!-- Top Row: Survey Code, Status Pill & Time -->
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <div class="flex items-center gap-2">
                  <Button
                    variant="subtle"
                    size="sm"
                    class="font-mono font-bold"
                    :title="__('Click to copy code')"
                    @click="copyCode(resp.response_uid)"
                  >
                    {{ resp.response_uid }}
                    <template #suffix>
                      <Check v-if="copiedCode === resp.response_uid" class="w-3 h-3" aria-hidden="true" />
                    </template>
                  </Button>
                </div>

                <div class="flex items-center gap-2">
                  <!-- Status Badge (Clean, No Loud Icons) -->
                  <span
                    class="px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wider"
                    :class="[
                      resp.status === 'Draft'
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                        : resp.is_quarantined || resp.wal_status === 'quarantined'
                          ? 'bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                          : resp.is_in_queue || !resp.synced
                            ? 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                            : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                    ]"
                  >
                    <span v-if="resp.status === 'Draft'">{{ __('Draft') }} ({{ resp.progress_percent || 0 }}%)</span>
                    <span v-else-if="resp.is_quarantined || resp.wal_status === 'quarantined'">{{ __('Needs Review') }}</span>
                    <span v-else-if="resp.is_in_queue || !resp.synced">{{ __('In Queue') }}</span>
                    <span v-else>{{ __('Synced') }}</span>
                  </span>
                  <span class="text-xs font-mono text-slate-400">
                    {{ formatTime(resp.updated_at || resp.created_at) }}
                  </span>
                </div>
              </div>

              <!-- Middle Row: Template Name & Dynamic Response Title -->
              <div class="space-y-0.5 min-w-0">
                <h4 class="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug break-words">
                  {{ resolveResponseTitle(resp.responses, resp.response_title_format, resp.template_title || resp.template_name) }}
                </h4>
                <div class="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap min-w-0">
                  <span class="truncate">{{ resp.template_title || resp.template_name }}</span>
                  <span>·</span>
                  <span>{{ resp.answerCount }} {{ __('answers recorded') }}</span>
                  <span v-if="resp.wal_attempts && resp.wal_attempts > 0" class="text-amber-600 font-medium">
                    · ({{ resp.wal_attempts }} sync {{ __('attempts') }})
                  </span>
                </div>
              </div>

              <!-- Quarantined / Needs Review Alert Box -->
              <div v-if="resp.is_quarantined || resp.wal_status === 'quarantined'" class="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 space-y-2">
                <div class="flex items-center justify-between">
                  <div class="font-bold flex items-center gap-1.5">
                    <span>{{ __('Quarantined (Needs Review)') }}</span>
                  </div>
                  <span class="text-[11px] font-mono text-rose-700 dark:text-rose-400 font-bold">
                    {{ resp.wal_attempts || 5 }} {{ __('attempts') }}
                  </span>
                </div>
                <p class="text-[11px] text-rose-800/90 dark:text-rose-300 font-mono">
                  {{ resp.quarantine_reason || __('Multiple sync failures. Please check survey values before retrying.') }}
                </p>
                <div class="pt-1 flex items-center gap-2">
                  <Button
                    @click="handleRetryQuarantined(resp.wal_id)"
                    :disabled="!isOnline"
                    class="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-bold text-xs transition cursor-pointer disabled:opacity-50 flex items-center gap-1 shadow-2xs"
                  >
                    <span>{{ __('Retry Sync') }}</span>
                  </Button>
                </div>
              </div>

              <!-- Unified Single Footer Action Bar (Zero Redundancy) -->
              <div class="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap min-w-0">
                <div class="flex items-center gap-2">
                  <!-- Draft: Resume button -->
                  <Button
                    v-if="resp.status === 'Draft'"
                    @click="resumeSpecificDraft(resp.template_name, resp.response_uid)"
                    class="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-xs active:scale-95 transition flex items-center gap-1 cursor-pointer"
                  >
                    <span>{{ __('Resume Draft') }}</span>
                    <span>→</span>
                  </Button>

                  <!-- View Answers (Primary for submitted, secondary for drafts) -->
                  <Button
                    @click="inspectResponse(resp)"
                    class="px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer"
                    :class="resp.status === 'Draft' ? 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700' : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-2xs font-bold'"
                  >
                    {{ __('View Answers') }}
                  </Button>
                </div>

                <div class="flex items-center gap-2">
                  <!-- Draft: Discard Option -->
                  <Button
                    v-if="resp.status === 'Draft'"
                    @click="deleteSpecificDraft(resp.response_uid)"
                    class="px-2.5 py-1 rounded-lg text-slate-400 hover:text-rose-600 text-xs font-medium transition cursor-pointer"
                    :title="__('Discard draft')"
                  >
                    {{ __('Discard') }}
                  </Button>

                  <!-- Submitted: Subtle Copy JSON -->
                  <Button
                    v-else
                    @click="copyResponseJson(resp)"
                    class="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition cursor-pointer font-medium"
                    :title="__('Copy raw JSON to clipboard')"
                  >
                    {{ copiedJsonId === resp.response_uid ? __('Copied') : __('Copy JSON') }}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <!-- 5. Cross-Verification Inspector: a nested Dialog, so Escape closes only it (#56) -->
      <Dialog
        :modelValue="Boolean(selectedInspectResponse)"
        :options="{ size: 'xl' }"
        @update:modelValue="(open) => !open && (selectedInspectResponse = null)"
      >
        <template #body>
          <div v-if="selectedInspectResponse" class="max-h-[calc(100dvh-6rem)] flex flex-col">
            <div class="px-4 py-3 sm:px-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
              <div class="min-w-0">
                <DialogTitle as="h2" class="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white break-words">
                  {{ __('Cross-Verification') }}: {{ selectedInspectResponse.response_uid }}
                </DialogTitle>
                <DialogDescription as="p" class="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {{ selectedInspectResponse.template_title || selectedInspectResponse.template_name }}
                </DialogDescription>
              </div>
              <Button
                @click="selectedInspectResponse = null"
                class="w-8 h-8 rounded-full text-slate-500 dark:text-slate-400 flex items-center justify-center cursor-pointer shrink-0"
                :label="__('Close')"
                :title="__('Close')"
              >
                <X class="w-4 h-4" aria-hidden="true" />
              </Button>
            </div>
            <div class="flex-1 min-h-0 overflow-y-auto overscroll-contain">
            <div v-if="selectedInspectResponse" class="p-4 sm:p-5 space-y-3">
              <div
                v-for="(val, code) in (selectedInspectResponse.responses || {})"
                :key="code"
                class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-left space-y-1"
              >
                <div class="text-[11px] font-mono font-bold text-slate-500 dark:text-slate-400">
                  {{ code }}
                </div>
                <div class="text-xs sm:text-sm font-extrabold text-slate-800 dark:text-slate-100 break-words">
                  {{ formatValue(val) }}
                </div>
              </div>
            </div>
            </div>
            <div class="px-4 py-3 sm:px-5 border-t border-slate-200 dark:border-slate-800 shrink-0">
              <div v-if="selectedInspectResponse" class="w-full flex justify-between gap-2 items-center">
                <Button
                  @click="copyResponseJson(selectedInspectResponse)"
                  class="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer flex items-center gap-1.5"
                >
                  <Check v-if="copiedJsonId === selectedInspectResponse.response_uid" class="w-3.5 h-3.5" />
                  <Copy v-else class="w-3.5 h-3.5" />
                  <span>{{ copiedJsonId === selectedInspectResponse.response_uid ? __('Copied') : __('Copy JSON') }}</span>
                </Button>
                <Button
                  @click="selectedInspectResponse = null"
                  class="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-700 active:scale-95 transition cursor-pointer flex items-center gap-1.5"
                >
                  <span>{{ __('Verified Good') }}</span>
                  <Check class="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          </div>
        </template>
      </Dialog>

      <!-- Discard-draft confirm: frappe-ui Dialog options render the title, message and actions -->
      <Dialog
        :modelValue="Boolean(draftToDiscard)"
        :options="discardDialogOptions"
        @update:modelValue="(open) => !open && (draftToDiscard = null)"
      />
    </div>
    </template>
  </Dialog>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { useClipboard } from "@vueuse/core";
import { Button, Dialog, toast } from "frappe-ui";
import { DialogDescription, DialogTitle } from "reka-ui";
import { X, Zap, ChevronDown, Trash2, FileText, Calendar, Check, Copy } from "lucide-vue-next";
import JSZip from "jszip";
import { useTranslation } from "../../composables/useTranslation";
import { useWAL } from "../../composables/useWAL";
import { csvCell } from "../../utils/csv";
import { resolveResponseTitle } from "../../utils/responseTitle";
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

const { __ } = useTranslation();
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
const copiedCode = ref("");
const copiedJsonId = ref("");
const hasCopiedAll = ref(false);
const isSyncingLocal = ref(false);
const isExportingZip = ref(false);
const isExportMenuOpen = ref(false);
const syncFeedbackMessage = ref("");
const selectedInspectResponse = ref(null);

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
        template_title: tmpl?.title || r.template_name,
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
  syncFeedbackMessage.value = __("Syncing queued submissions and drafts to server...");
  try {
    const summary = await forceSyncAll();
    await loadResponses();
    syncFeedbackMessage.value = summary.message || __("Sync completed!");
    emit("sync-all");
    setTimeout(() => {
      syncFeedbackMessage.value = "";
    }, 5000);
  } catch (e) {
    syncFeedbackMessage.value = "";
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

function resumeDraft(templateName) {
  emit("resume-draft", templateName);
  emit("close");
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

const todayCount = computed(() => {
  const todayStr = new Date().toDateString();
  return responsesList.value.filter((r) => {
    const d = new Date(r.updated_at || r.created_at || r.captured_at_local || Date.now());
    return d.toDateString() === todayStr && r.status !== "Draft";
  }).length;
});

const queuedCount = computed(() => {
  return responsesList.value.filter((r) => r.is_in_queue || (!r.synced && r.status !== "Draft" && !r.is_quarantined && r.wal_status !== "quarantined")).length;
});

const quarantinedCount = computed(() => {
  return responsesList.value.filter((r) => r.is_quarantined || r.wal_status === "quarantined").length;
});

const draftsCount = computed(() => {
  return responsesList.value.filter((r) => r.status === "Draft").length;
});

const syncedCount = computed(() => {
  return responsesList.value.filter((r) => r.synced && r.status !== "Draft").length;
});

const filteredResponses = computed(() => {
  if (activeFilter.value === "today") {
    const todayStr = new Date().toDateString();
    return responsesList.value.filter((r) => {
      const d = new Date(r.updated_at || r.created_at || r.captured_at_local || Date.now());
      return d.toDateString() === todayStr && r.status !== "Draft";
    });
  }
  if (activeFilter.value === "queue") {
    return responsesList.value.filter((r) => r.is_in_queue || (!r.synced && r.status !== "Draft" && !r.is_quarantined && r.wal_status !== "quarantined"));
  }
  if (activeFilter.value === "quarantined") {
    return responsesList.value.filter((r) => r.is_quarantined || r.wal_status === "quarantined");
  }
  if (activeFilter.value === "drafts") {
    return responsesList.value.filter((r) => r.status === "Draft");
  }
  if (activeFilter.value === "synced") {
    return responsesList.value.filter((r) => r.synced && r.status !== "Draft");
  }
  return responsesList.value;
});

const groupedResponses = computed(() => {
  const groups = new Map();
  const todayStr = new Date().toDateString();
  const yesterday = new Date(Date.now() - 86400000).toDateString();

  for (const r of filteredResponses.value) {
    const d = new Date(r.updated_at || r.created_at || Date.now());
    const dateKey = d.toDateString();

    let dateLabel = d.toLocaleDateString(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    if (dateKey === todayStr) {
      dateLabel = `Today · ${dateLabel}`;
    } else if (dateKey === yesterday) {
      dateLabel = `Yesterday · ${dateLabel}`;
    }

    if (!groups.has(dateKey)) {
      groups.set(dateKey, { dateLabel, items: [] });
    }
    groups.get(dateKey).items.push(r);
  }

  return Array.from(groups.values());
});

function formatTime(isoStr) {
  if (!isoStr) return "";
  try {
    return new Date(isoStr).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch (e) {
    return "";
  }
}

function formatValue(val) {
  if (val === null || val === undefined) return "—";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

// VueUse falls back to execCommand where the Clipboard API is missing or refused. `mark` is the
// ref that shows "Copied" beside the copied item: it holds `value` for two seconds, then `empty`.
// Returns whether the copy went through.
const { copy: copyText } = useClipboard({ legacy: true });
async function copyAndMark(text, mark, value, empty = "") {
  try {
    await copyText(text);
    mark.value = value;
    setTimeout(() => {
      if (mark.value === value) mark.value = empty;
    }, 2000);
    return true;
  } catch (e) {
    toast.error(__("Could not copy: {0}", [e.message || e]));
    return false;
  }
}

// the check mark is only seen, so the toast says it to a screen reader too
async function copyCode(code) {
  if (await copyAndMark(code, copiedCode, code)) toast.success(__("Response code copied"));
}

function copyResponseJson(resp) {
  return copyAndMark(JSON.stringify(resp, null, 2), copiedJsonId, resp.response_uid);
}

async function generateFullBackupPayload() {
  const allWal = await db.wal.filter(mine).toArray().catch(() => []);
  const allResp = await db.responses.filter(mine).toArray().catch(() => []);
  return {
    backup_version: "2.0",
    exported_at: new Date().toISOString(),
    device_user: (window.frappe && window.frappe.user) || "Administrator",
    summary: {
      total_records: responsesList.value.length,
      in_queue_count: queuedCount.value,
      drafts_count: draftsCount.value,
      synced_count: syncedCount.value,
    },
    records: responsesList.value,
    raw_wal_queue: allWal,
    raw_responses_db: allResp,
  };
}

function generateCsvString() {
  if (!responsesList.value.length) return "";
  const rows = [
    ["Response UID", "Template", "Status", "Synced", "In Queue", "Date", "Respondent", "Answers Count", "Raw Answers JSON"],
  ];
  for (const r of responsesList.value) {
    rows.push([
      `"${r.response_uid}"`,
      csvCell(r.template_title || r.template_name),
      `"${r.status || 'Submitted'}"`,
      r.synced ? "Yes" : "No",
      r.is_in_queue ? "Yes" : "No",
      `"${r.updated_at || r.created_at || ''}"`,
      csvCell(r.respondentName),
      r.answerCount || 0,
      `"${JSON.stringify(r.responses || {}).replace(/"/g, '""')}"`,
    ]);
  }
  return rows.map((e) => e.join(",")).join("\n");
}

async function exportToJson() {
  try {
    const backupData = await generateFullBackupPayload();
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backupData, null, 2));
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", `OmniQuery_Full_Backup_${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  } catch (e) {
    toast.error(__("Export failed: {0}", [e.message || e]));
  }
}

async function copyFullBackupJson() {
  try {
    const backupData = await generateFullBackupPayload();
    await copyAndMark(JSON.stringify(backupData, null, 2), hasCopiedAll, true, false);
  } catch (e) {
    toast.error(__("Could not copy: {0}", [e.message || e]));
  }
}

function exportToCsv() {
  try {
    const csvContent = generateCsvString();
    if (!csvContent) return;
    const encodedUri = encodeURI("data:text/csv;charset=utf-8," + csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `OmniQuery_Responses_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch (e) {
    toast.error(__("CSV export failed: {0}", [e.message || e]));
  }
}

async function exportToZip() {
  if (!responsesList.value.length) return;
  isExportingZip.value = true;
  try {
    const zip = new JSZip();
    const backupData = await generateFullBackupPayload();
    const timestampStr = new Date().toISOString().slice(0, 10);

    // 1. Manifest
    zip.file(
      "manifest.json",
      JSON.stringify(
        {
          package_title: "OmniQuery Field Data Recovery & Archive",
          exported_at: new Date().toISOString(),
          surveyor: (window.frappe && window.frappe.user) || "Administrator",
          counts: {
            total: responsesList.value.length,
            in_queue: queuedCount.value,
            drafts: draftsCount.value,
            synced: syncedCount.value,
          },
        },
        null,
        2
      )
    );

    // 2. Full consolidated JSON
    zip.file("all_records.json", JSON.stringify(backupData, null, 2));

    // 3. Tabular CSV
    const csvData = generateCsvString();
    if (csvData) {
      zip.file("records_summary.csv", csvData);
    }

    // 4. Individual responses folder with individual JSON files
    const surveysFolder = zip.folder("individual_surveys");
    for (const r of responsesList.value) {
      const fileName = `${r.response_uid}.json`;
      surveysFolder.file(fileName, JSON.stringify(r, null, 2));
    }

    // 4b. Media folder for recorded audio blobs
    try {
      const audioRecords = await db.audio_recordings.filter(mine).toArray();
      if (audioRecords.length > 0) {
        const mediaFolder = zip.folder("media");
        for (const rec of audioRecords) {
          if (rec.blob && rec.response_uid) {
            const ext = (rec.mime_type || "").includes("mp4") ? "mp4" : "webm";
            // file_name names a later part of the same interview apart from the first (#37)
            mediaFolder.file(rec.file_name || `interview_${rec.response_uid}.${ext}`, rec.blob);
          }
        }
      }
    } catch (mediaErr) {
      console.warn("Could not bundle audio blobs into ZIP:", mediaErr);
    }

    // 5. Audit Instructions
    zip.file(
      "README.txt",
      `============================================================
OMNIQUERY EMERGENCY FIELD RECOVERY ARCHIVE
============================================================
Exported: ${new Date().toLocaleString()}
Surveyor: ${(window.frappe && window.frappe.user) || "Administrator"}
Total Records: ${responsesList.value.length} (In Queue: ${queuedCount.value}, Drafts: ${draftsCount.value}, Synced: ${syncedCount.value})

ARCHIVE LAYOUT:
- manifest.json: Metadata and verification totals
- all_records.json: Complete raw and parsed IndexedDB snapshot
- records_summary.csv: Tabular data for Excel / Google Sheets
- individual_surveys/: Standalone JSON files for each survey response
- media/: Interview audio recordings (.webm / .mp4)

RECOVERY NOTE:
Transfer this ZIP file to your study supervisor or operations lead. 
Individual JSON files can be ingested directly into the OmniQuery backend.
`
    );

    // Generate zip blob
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    const url = URL.createObjectURL(blob);
    const downloadAnchor = document.createElement("a");
    downloadAnchor.href = url;
    downloadAnchor.download = `OmniQuery_Recovery_Archive_${timestampStr}.zip`;
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (e) {
    toast.error(__("ZIP export failed: {0}", [e.message || e]));
  } finally {
    isExportingZip.value = false;
  }
}

function inspectResponse(resp) {
  selectedInspectResponse.value = resp;
}

async function handleCompactStorage() {
  const pruned = await compactLocalStorage(30);
  await loadResponses();
  emit("drafts-changed");
  if (pruned > 0) {
    syncFeedbackMessage.value = __('Cleaned up {0} old synced responses to free local storage', [pruned]);
  } else {
    syncFeedbackMessage.value = __('Storage already compact. Zero old records required cleanup.');
  }
  setTimeout(() => {
    syncFeedbackMessage.value = "";
  }, 4000);
}
</script>
