<template>
  <div class="card p-4 sm:p-5 space-y-4">
    <div>
      <p class="text-xs-medium text-slate-600 dark:text-slate-400">{{ formattedToday }}</p>
      <h2 class="text-lg-bold sm:text-xl-bold text-slate-900 dark:text-white leading-tight">
        {{ __('Welcome,') }} {{ displayName }}
      </h2>
    </div>

    <!-- Active draft quick-resume card, right under the greeting so Resume is above the fold at 375px (#41) -->
    <div
      v-if="topDraft"
      class="tint-amber p-4 space-y-2.5 min-w-0 overflow-hidden"
    >
      <div class="flex items-center justify-between gap-2 text-xs-medium text-amber-900 dark:text-amber-200 flex-wrap min-w-0">
        <span class="inline-flex items-center gap-1.5 text-xs-bold">
          <Clock class="w-3.5 h-3.5" aria-hidden="true" />
          {{ __('In-Progress Draft') }}
        </span>
        <span>{{ __('Last saved') }} {{ formatRelativeTime(topDraft.updated_at) }}</span>
      </div>

      <div class="space-y-0.5 min-w-0">
        <h3 class="text-base-bold text-slate-900 dark:text-white leading-snug break-words">{{ draftTitle }}</h3>
        <p v-if="addsFact(topDraft.title, draftTitle)" class="text-xs-medium text-slate-600 dark:text-slate-400 truncate">
          {{ topDraft.title }}
        </p>
      </div>

      <!-- Resume only: Start new is the survey's own action, on its catalog card (#18). Full width at 375px. -->
      <div class="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
        <div class="flex flex-1 items-center gap-2 text-xs-bold text-amber-900 dark:text-amber-200">
          <div class="flex-1 h-2 bg-amber-200/80 dark:bg-amber-900/60 rounded-full overflow-hidden">
            <div class="h-full bg-amber-500 dark:bg-amber-400 rounded-full" :style="{ width: `${topDraft.progress_percent || 0}%` }" />
          </div>
          <span>{{ topDraft.progress_percent || 0 }}%</span>
        </div>
        <div class="flex">
          <Button
            v-bind="primaryButtonProps"
            size="lg"
            :iconLeft="Play"
            :label="__('Resume survey')"
            class="flex-1 sm:flex-initial"
            :title="__('Resume editing this saved draft')"
            @click="$emit('resume-draft', topDraft.template_name)"
          />
        </div>
      </div>
    </div>

    <!-- Not in any project yet (#57); the draft above and the queue below stay, so unsynced work is never hidden -->
    <div
      v-if="isUnassigned"
      role="status"
      class="tint-amber p-3 sm:p-3.5 flex items-start gap-2.5 text-sm-bold text-amber-900 dark:text-amber-200"
    >
      <UserX class="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
      <p>{{ __('You are not assigned to a project yet. Ask your supervisor.') }}</p>
    </div>

    <!-- The server will not take these until someone acts, so they are never left out of sight -->
    <div v-if="refusedCount" role="status" data-refused class="tint-red p-3 flex items-center justify-between gap-2 flex-wrap text-sm-medium text-rose-900 dark:text-rose-200">
      <p>{{ refusedText }}</p>
      <Button variant="outline" size="md" :label="__('See why')" @click="$emit('open-filtered-forms', 'quarantined')" />
    </div>

    <div v-if="isManager" class="tint-blue p-3 flex items-center justify-between gap-2 flex-wrap text-sm-medium text-blue-900 dark:text-blue-200">
      <!-- the desk is not kept offline, so without internet the link would open an error page -->
      <p>{{ isOnline ? __('Review the forms your team has submitted.') : __('The review queue needs internet.') }}</p>
      <Button
        v-if="isOnline"
        href="/desk/omniquery"
        target="_self"
        variant="outline"
        size="md"
        :iconRight="ArrowUpRight"
        :label="__('Go to Review Queue')"
      />
    </div>

    <!-- Each tile opens Filled Forms with its filter on -->
    <div class="space-y-2">
      <h3 class="text-sm-bold text-slate-700 dark:text-slate-300">{{ __('Filled Forms') }}</h3>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 min-w-0">
        <div v-for="tile in tiles" :key="tile.filter" :class="tile.tint" class="min-w-0">
          <Button
            variant="ghost"
            class="stat-tile"
            :data-tile="tile.filter"
            :label="`${tile.label}: ${tile.value}, ${tile.note}`"
            @click="$emit('open-filtered-forms', tile.filter)"
          >
            <span class="block space-y-1" :class="tile.text">
              <span class="flex items-center justify-between gap-1 text-sm-bold">
                <span class="truncate">{{ tile.label }}</span>
                <component :is="tile.icon" class="w-4 h-4 shrink-0" />
              </span>
              <span class="block text-3xl-bold">{{ tile.value }}</span>
              <span v-if="tile.progress != null" class="block h-1.5 rounded-full overflow-hidden bg-emerald-200 dark:bg-emerald-900">
                <span class="block h-full rounded-full bg-emerald-600 dark:bg-emerald-400" :style="{ width: `${tile.progress}%` }" />
              </span>
              <span class="block truncate text-xs-medium">{{ tile.note }}</span>
            </span>
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, onMounted, watch } from "vue";
import { Button, call } from "frappe-ui";
import { ArrowUpRight, ClipboardList, Clock, FileText, Play, Trophy, UserX, Zap } from "lucide-vue-next";
import { primaryButtonProps } from "../../utils/brandButton";
import { useTranslation } from "../../composables/useTranslation";
import { useUserRoles } from "../../composables/useUserRoles";
import { useSession } from "../../composables/useSession";
import { resolveResponseTitle } from "../../utils/responseTitle";
import { templatesOfProject } from "../../utils/projectTemplates";
import { latestDraft } from "../../utils/drafts";
import { addsFact } from "../../utils/text";
import { db, mine } from "../../services/db";

const props = defineProps({
  pendingWALCount: {
    type: Number,
    default: 0,
  },
  // photos and signatures still to be sent, of interviews that are
  unsentFileCount: {
    type: Number,
    default: 0,
  },
  // interviews the server refused, which stay on this device
  refusedCount: {
    type: Number,
    default: 0,
  },
  isOnline: {
    type: Boolean,
    default: true,
  },
  activeDrafts: {
    type: Object,
    default: () => ({}),
  },
  // every Draft on this device, as the Filled Forms dialog lists them (#56)
  drafts: {
    type: Array,
    default: () => [],
  },
  templates: {
    type: Array,
    default: () => [],
  },
  selectedProject: {
    type: String,
    default: "ALL",
  },
  userRoles: {
    type: Array,
    default: () => [],
  },
  isUnassigned: {
    type: Boolean,
    default: false,
  },
});

defineEmits(["resume-draft", "open-filtered-forms"]);

const { __, dateLocale } = useTranslation();

const dailyTarget = ref(null);
const serverTodayCount = ref(0);
const serverTotalCount = ref(0);
const serverApprovedCount = ref(0);
const localTodayCount = ref(0);
const localTotalCount = ref(0);

const { displayName } = useSession();

const { isManager, isSurveyor } = useUserRoles(() => props.userRoles);

const formattedToday = computed(() => {
  const d = new Date();
  return d.toLocaleDateString(dateLocale.value, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
});

function projectTemplateNames(projectId) {
  return new Set(templatesOfProject(props.templates, projectId).map((t) => t.name || t.template_name));
}

async function refreshLocalMetrics() {
  try {
    let allSubmitted = await db.responses
      .where("status")
      .equals("Submitted")
      .filter(mine)
      .toArray();

    if (props.selectedProject && props.selectedProject !== "ALL") {
      // A project with no templates has no submissions here, never every project's (#15)
      const allowedTemplates = projectTemplateNames(props.selectedProject);
      allSubmitted = allSubmitted.filter((r) =>
        allowedTemplates.has(r.survey_template || r.template_name)
      );
    }

    localTotalCount.value = allSubmitted.length;

    const todayStr = new Date().toDateString();
    const todaySubmitted = allSubmitted.filter((r) => {
      const d = new Date(r.updated_at || r.created_at || Date.now());
      return d.toDateString() === todayStr;
    });

    localTodayCount.value = todaySubmitted.length;
  } catch (e) {
    localTotalCount.value = 0;
    localTodayCount.value = 0;
  }
}

async function fetchServerMetrics() {
  if (!props.isOnline) return;
  const project = props.selectedProject;
  try {
    const args = project && project !== "ALL" ? { project } : {};
    const msg = await call("omniquery.api.survey.get_surveyor_kpis", args);
    if (project !== props.selectedProject) return; // another project was picked while this one loaded
    if (msg) {
      serverTodayCount.value = Number(msg.today_count) || 0;
      serverTotalCount.value = Number(msg.total_count) || 0;
      serverApprovedCount.value = Number(msg.approved_count) || 0;
      if (msg.daily_target != null && Number(msg.daily_target) > 0) {
        dailyTarget.value = Number(msg.daily_target);
      } else {
        dailyTarget.value = null;
      }
    }
  } catch (e) {
    // the counts keep the last values, and the local queue still shows today's work
    console.warn("Could not load the surveyor KPIs:", e);
  }
}

const completedToday = computed(() => {
  return Math.max(localTodayCount.value, serverTodayCount.value);
});

const totalCompleted = computed(() => {
  return Math.max(localTotalCount.value, serverTotalCount.value);
});

// a target is a surveyor's own, and needs a project to count for
const target = computed(() => (isSurveyor.value && !isManager.value && !props.isUnassigned && dailyTarget.value) || 0);

const todayTile = computed(() => {
  if (!target.value) return { value: completedToday.value, note: __("Completed") };
  const left = target.value - completedToday.value;
  return {
    value: `${completedToday.value} / ${target.value}`,
    note: left > 0 ? __("{0} left for target", [left]) : __("Target reached!"),
    progress: Math.min(100, Math.round((completedToday.value / target.value) * 100)),
  };
});

const TONES = {
  green: { tint: "tint-green", text: "text-emerald-900 dark:text-emerald-200" },
  amber: { tint: "tint-amber", text: "text-amber-900 dark:text-amber-200" },
  blue: { tint: "tint-blue", text: "text-blue-900 dark:text-blue-200" },
  gray: { tint: "inset-box", text: "text-slate-800 dark:text-slate-200" },
};

const queueNote = computed(() => {
  if (props.pendingWALCount) return __("Pending sync");
  if (props.unsentFileCount) return __("Photos to send: {0}", [props.unsentFileCount]);
  return props.refusedCount ? __("None pending") : __("All synced");
});

// `filter` is the Filled Forms filter the tile opens. Queue and Drafts are device-wide, as that
// dialog lists them, so the two agree (#56).
const tiles = computed(() => [
  { filter: "today", label: __("Today"), icon: ClipboardList, ...TONES.green, ...todayTile.value },
  {
    filter: "queue",
    label: __("Queue"),
    icon: Zap,
    ...TONES[props.pendingWALCount || props.unsentFileCount ? "amber" : "gray"],
    value: props.pendingWALCount,
    note: queueNote.value,
  },
  {
    filter: "drafts",
    label: __("Drafts"),
    icon: FileText,
    ...TONES.blue,
    value: props.drafts.length,
    note: props.drafts.length ? __("In progress") : __("None pending"),
  },
  {
    filter: "all",
    label: __("Total"),
    icon: Trophy,
    ...TONES.gray,
    value: totalCompleted.value,
    note: serverApprovedCount.value ? `${serverApprovedCount.value} ${__("Approved")}` : __("Submitted records"),
  },
]);

const refusedText = computed(() =>
  props.refusedCount === 1
    ? __("1 interview was not accepted. Its answers are still on this device.")
    : __("{0} interviews were not accepted. Their answers are still on this device.", [props.refusedCount])
);

const topDraft = computed(() => {
  const draft = latestDraft(props.activeDrafts, props.templates, props.selectedProject);
  if (!draft) return null;
  const tmpl = props.templates.find((t) => (t.name || t.template_name) === draft.template_name);
  return {
    ...draft,
    title: tmpl?.title || draft.title || draft.template_name,
    response_title_format: tmpl?.response_title_format || draft.response_title_format || "{respondent_name} - {village_gp} ({enterprise_name})",
  };
});

// the draft's own title (its respondent, from the survey's title format), else the survey's title;
// the survey's title shows under it only when it adds a fact (#18)
const draftTitle = computed(() =>
  topDraft.value ? resolveResponseTitle(topDraft.value.responses, topDraft.value.response_title_format, topDraft.value.title) : ""
);

function formatRelativeTime(isoStr) {
  if (!isoStr) return __("recently");
  try {
    const diffMs = Date.now() - new Date(isoStr).getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return __("just now");
    if (mins < 60) return __("{0} min ago", [mins]);
    const hours = Math.floor(mins / 60);
    if (hours < 24) return __("{0} h ago", [hours]);
    return new Date(isoStr).toLocaleDateString(dateLocale.value);
  } catch (e) {
    return __("recently");
  }
}

watch(() => props.selectedProject, () => {
  refreshLocalMetrics();
  fetchServerMetrics();
});

watch(() => props.pendingWALCount, () => {
  refreshLocalMetrics();
  fetchServerMetrics();
});

watch(() => props.activeDrafts, () => {
  refreshLocalMetrics();
}, { deep: true });

onMounted(() => {
  refreshLocalMetrics();
  fetchServerMetrics();
});
</script>
