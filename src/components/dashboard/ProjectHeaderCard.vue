<template>
  <section v-if="project" class="card p-4 sm:p-5 space-y-3 min-w-0">
    <div v-if="projectList.length > 1" class="flex items-center justify-between gap-2">
      <span class="text-xs-medium text-slate-600 dark:text-slate-400">
        {{ __('Project {0} of {1}', [projectList.indexOf(project) + 1, projectList.length]) }}
      </span>
      <Dropdown :options="projectOptions" align="end">
        <Button variant="outline" :iconRight="ChevronDown" :label="__('Change project')" />
      </Dropdown>
    </div>

    <!-- polite: a project picked from the menu is read out, as focus goes back to the button -->
    <div class="space-y-1 min-w-0" aria-live="polite">
      <h1 class="text-lg-bold sm:text-xl-bold text-slate-900 dark:text-white leading-snug break-words">
        {{ project.project_name }}
        <span v-if="project.showId" class="text-xs-medium font-mono text-slate-500 dark:text-slate-400">{{ project.id }}</span>
      </h1>
      <p v-if="project.grantor_organization" class="text-sm-medium text-slate-600 dark:text-slate-300">
        {{ project.grantor_organization }}
      </p>
      <p v-if="project.showWorkspace" class="text-xs-medium text-slate-600 dark:text-slate-400">
        {{ project.workspace_title }}
      </p>
      <p v-if="project.showDescription" class="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
        {{ project.description }}
      </p>
    </div>

    <div class="pt-3 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between gap-2 flex-wrap min-w-0">
      <span v-if="allCached" class="inline-flex items-center gap-1.5 text-xs-bold text-emerald-700 dark:text-emerald-400">
        <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
        <span>{{ __('All Downloaded Offline') }}</span>
      </span>
      <span v-else class="text-xs-medium text-slate-600 dark:text-slate-400">
        {{ cachedCount }}/{{ surveys.length }} {{ __('Ready Offline') }}
      </span>

      <div class="flex items-center gap-2 flex-wrap min-w-0">
        <Button
          v-if="!allCached && isOnline"
          v-bind="softButtonProps"
          :iconLeft="Download"
          :label="__('Download all for offline')"
          :title="__('Download all survey templates for this project so they can be filled offline')"
          @click="$emit('download-project-surveys', project.id)"
        />
        <!-- Two whole labels, not one split in half, so each translates as a phrase; the long one
             waits for sm: so the button fits at 375px (#41) -->
        <Button
          variant="subtle"
          :iconLeft="BookOpen"
          :iconRight="ArrowRight"
          class="min-w-0 max-w-full"
          @click="$emit('open-project-details', project.id)"
        >
          <span class="sm:hidden">{{ __('Project details') }}</span>
          <span class="hidden sm:inline">{{ __('Project details and training materials') }}</span>
        </Button>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, watch } from "vue";
import { Button, Dropdown } from "frappe-ui";
import { ArrowRight, BookOpen, ChevronDown, Download } from "lucide-vue-next";
import { softButtonProps } from "../../utils/brandButton";
import { useTranslation } from "../../composables/useTranslation";
import { ALL_PROJECTS, templatesOfProject } from "../../utils/projectTemplates";
import { addsFact, textKey } from "../../utils/text";

const props = defineProps({
  templates: {
    type: Array,
    default: () => [],
  },
  selectedProject: {
    type: String,
    default: "ALL",
  },
  cachedTemplatesMap: {
    type: Object,
    default: () => ({}),
  },
  isOnline: {
    type: Boolean,
    default: true,
  },
});

const emit = defineEmits([
  "update:selectedProject",
  "open-project-details",
  "download-project-surveys",
]);

const { __ } = useTranslation();

const SAVED_PROJECT_KEY = "omniquery_selected_project";

// The user's projects, keyed by the project itself: two projects can share a title, and keying by
// the title would hide the second one and its surveys (#15). Projects whose titles collide show
// their id, so the surveyor can tell them apart.
const projectList = computed(() => {
  const map = new Map();

  for (const t of props.templates) {
    const id = t.project || t.project_name;
    if (!id || map.has(id)) continue;
    map.set(id, {
      id,
      project_name: t.project_name || t.project,
      grantor_organization: t.grantor_organization || "",
      workspace_title: t.workspace_title || "",
      description: t.project_description || t.description || "",
    });
  }

  const cards = Array.from(map.values());
  const titleCounts = new Map();
  for (const card of cards) {
    const key = textKey(card.project_name);
    titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
  }
  // each line shows only when it adds a fact the card does not already show (#18)
  return cards.map((card) => ({
    ...card,
    showId: titleCounts.get(textKey(card.project_name)) > 1,
    showWorkspace: addsFact(card.workspace_title, card.grantor_organization),
    showDescription: addsFact(card.description, card.project_name, card.grantor_organization),
  }));
});

const project = computed(() => projectList.value.find((p) => p.id === props.selectedProject) || projectList.value[0]);
const surveys = computed(() => templatesOfProject(props.templates, project.value?.id));
const cachedCount = computed(() => surveys.value.filter((t) => props.cachedTemplatesMap[t.name]).length);
const allCached = computed(() => cachedCount.value === surveys.value.length);

const projectOptions = computed(() =>
  projectList.value.map((p) => ({
    label: p.project_name,
    description: p.showId ? p.id : undefined,
    selected: p.id === project.value.id,
    onClick: () => selectProject(p.id),
  }))
);

function selectProject(id) {
  localStorage.setItem(SAVED_PROJECT_KEY, id);
  emit("update:selectedProject", id);
}

// The project on the card is the one the page lists surveys for. The choice starts as ALL_PROJECTS, or
// as a project saved here that the user may have left since, which would list every survey or none under
// this card's title. Only a project the user picks is saved: a list that is still loading must not
// replace it.
watch(
  () => projectList.value.map((p) => p.id),
  (ids) => {
    if (!ids.length) return;
    const saved = localStorage.getItem(SAVED_PROJECT_KEY);
    const choice = [saved, props.selectedProject].find((id) => ids.includes(id)) || (ids.length > 1 ? ids[0] : ALL_PROJECTS);
    if (choice !== props.selectedProject) emit("update:selectedProject", choice);
  },
  { immediate: true }
);
</script>
