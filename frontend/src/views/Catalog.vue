<template>
  <div class="space-y-4">
    <ProjectHeaderCard
      v-if="s.showCatalog"
      :templates="s.availableTemplates"
      :cachedTemplatesMap="s.cachedTemplatesMap"
      :isOnline="s.isOnline"
      v-model:selectedProject="s.selectedProject"
      @open-project-details="s.openProjectPage"
      @download-project-surveys="s.handleDownloadProjectSurveys"
    />

    <SurveyorDashboard
      :pendingWALCount="s.pendingWALCount"
      :unsentFileCount="s.unsentFileCount"
      :refusedCount="s.quarantinedWALCount"
      :isOnline="s.isOnline"
      :activeDrafts="s.activeDrafts"
      :drafts="s.allDrafts"
      :templates="s.availableTemplates"
      :selectedProject="s.selectedProject"
      :isUnassigned="s.isUnassigned"
      @resume-draft="s.selectSurvey"
      @open-filtered-forms="s.openFilteredFilledForms"
    />

    <div v-if="s.showCatalog" class="space-y-2.5 pt-1">
      <p class="px-1 text-sm-bold text-slate-700 dark:text-slate-300">
        {{ __('Available Surveys') }} ({{ filteredTemplates.length }})
      </p>

      <div class="flex items-center gap-2">
        <TextInput
          type="text"
          size="lg"
          variant="outline"
          ref="searchInput"
          class="flex-1"
          v-model="s.searchQuery"
          :placeholder="__('Search surveys...')"
          :aria-label="__('Search surveys')"
        >
          <template #prefix>
            <Search class="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          </template>
          <!-- always passed: TextInput pads for a suffix only if the slot is there on first render -->
          <template #suffix>
            <Button v-if="s.searchQuery" variant="ghost" :label="__('Clear search')" :title="__('Clear search')" @click="clearSearch">
              <template #icon><X class="w-4 h-4" aria-hidden="true" /></template>
            </Button>
          </template>
        </TextInput>
      </div>
    </div>

    <!-- An unassigned user sees the dashboard's ask-your-supervisor card instead -->
    <div v-if="s.showCatalog && !s.catalogAlert && filteredTemplates.length === 0" data-empty-templates class="card p-8 text-center space-y-3">
      <template v-if="s.searchQuery.trim()">
        <p class="text-sm-bold text-slate-800 dark:text-slate-200">{{ __('No surveys match "{0}"', [s.searchQuery.trim()]) }}</p>
        <Button variant="outline" size="lg" :label="__('Clear search')" @click="clearSearch" />
      </template>
      <template v-else>
        <p class="text-sm-bold text-slate-800 dark:text-slate-200">{{ __('No active surveys available.') }}</p>
        <p class="text-xs text-slate-600 dark:text-slate-400">{{ __('Check your network connection or permissions.') }}</p>
      </template>
    </div>

    <SurveyCard
      v-for="tmpl in filteredTemplates"
      :key="tmpl.name"
      :survey="tmpl"
      :cached="s.cachedTemplatesMap[tmpl.name]"
      :isOnline="s.isOnline"
      :downloading="s.downloadingSurveyId === tmpl.name"
      :loading="s.loadingSurveyId === tmpl.name"
      :draftPercent="hasOwnDraft(tmpl.name) ? s.activeDrafts[tmpl.name].progress_percent || 0 : null"
      :startLabel="startLabel(tmpl.name)"
      :offerStartNew="hasOwnDraft(tmpl.name)"
      @start="s.selectSurvey(tmpl.name, { startNew: tmpl.name === resumedAbove })"
      @start-new="s.selectSurvey(tmpl.name, { startNew: true })"
      @download="s.handleDownloadSurvey(tmpl.name)"
    />
  </div>
</template>

<script setup>
import { computed, useTemplateRef } from "vue";
import { Button, TextInput } from "frappe-ui";
import { Search, X } from "lucide-vue-next";
import ProjectHeaderCard from "../components/dashboard/ProjectHeaderCard.vue";
import SurveyorDashboard from "../components/dashboard/SurveyorDashboard.vue";
import SurveyCard from "../components/survey/SurveyCard.vue";
import { useTranslation } from "../composables/useTranslation";
import { useSurveySession } from "../composables/useSurveyApp";
import { inProject } from "../utils/projectTemplates";
import { latestDraft } from "../utils/drafts";

const s = useSurveySession();
const { __ } = useTranslation();

// Clear search unmounts its own button, so focus goes back to the field instead of the page
const searchInput = useTemplateRef("searchInput");
function clearSearch() {
  s.searchQuery = "";
  searchInput.value?.focus();
}

// The dashboard's draft card resumes this survey's draft, so its card here offers Start new instead
// of a second Resume (#18)
const resumedAbove = computed(() => latestDraft(s.activeDrafts, s.availableTemplates, s.selectedProject)?.template_name);

const hasOwnDraft = (name) => Boolean(s.activeDrafts[name]) && name !== resumedAbove.value;

function startLabel(name) {
  if (name === resumedAbove.value) return __("Start new");
  return hasOwnDraft(name) ? __("Resume survey") : __("Start survey");
}

const filteredTemplates = computed(() => {
  const q = s.searchQuery.trim().toLowerCase();
  return s.availableTemplates.filter((t) => {
    if (!inProject(t, s.selectedProject)) return false;
    if (!q) return true;
    const title = (t.title || "").toLowerCase();
    const name = (t.name || "").toLowerCase();
    const pName = (t.project_name || t.project || "").toLowerCase();
    const cat = (t.target_category || "").toLowerCase();
    return title.includes(q) || name.includes(q) || pName.includes(q) || cat.includes(q);
  });
});
</script>
