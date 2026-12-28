<template>
  <div class="space-y-3">
    <div v-if="surveys.length > 0" class="flex items-center justify-between text-xs-bold px-1 text-slate-600 dark:text-slate-300 flex-wrap gap-2">
      <div class="flex items-center gap-2">
        <span>{{ __('Select a survey to start collecting field data') }}</span>
        <span>·</span>
        <span class="text-emerald-700 dark:text-emerald-400 font-bold">
          {{ cachedSurveysCount }}/{{ surveys.length }} {{ __('Ready Offline') }}
        </span>
      </div>

      <Button
        v-if="cachedSurveysCount < surveys.length && isOnline"
        v-bind="softButtonProps"
        size="md"
        :iconLeft="Download"
        :label="__('Download all for offline')"
        @click="$emit('download-project-surveys', projectId)"
      />
    </div>

    <div v-if="surveys.length === 0" class="card p-8 text-center space-y-2">
      <Inbox class="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
      <h3 class="text-sm-bold text-slate-800 dark:text-slate-200">{{ __('No published surveys found for this project') }}</h3>
      <p class="text-xs text-slate-500">{{ __('Please check with your field supervisor or reload your template list.') }}</p>
    </div>

    <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      <!-- only a description of the survey's own: the project's is in the page header (#18) -->
      <SurveyCard
        v-for="s in surveys"
        :key="s.name"
        headingLevel="h3"
        :survey="s"
        :description="addsFact(s.description, s.title || s.name, ...shownFacts) ? s.description : ''"
        :cached="cachedTemplatesMap[s.name]"
        :isOnline="isOnline"
        @start="$emit('select-survey', s.name)"
        @download="$emit('download-survey', s.name)"
      />
    </div>
  </div>
</template>

<script setup>
import { computed } from "vue";
import { Button } from "frappe-ui";
import { Download, Inbox } from "lucide-vue-next";
import SurveyCard from "../survey/SurveyCard.vue";
import { softButtonProps } from "../../utils/brandButton";
import { useTranslation } from "../../composables/useTranslation";
import { addsFact } from "../../utils/text";

// A project's surveys, each ready to fill or download for offline use
const props = defineProps({
  surveys: { type: Array, default: () => [] },
  cachedTemplatesMap: { type: Object, default: () => ({}) },
  isOnline: { type: Boolean, default: true },
  projectId: { type: String, required: true },
  // what the page already shows above the list (the project's title, grantor and description),
  // so a survey description that only repeats one of them is not shown again
  shownFacts: { type: Array, default: () => [] },
});

defineEmits(["select-survey", "download-survey", "download-project-surveys"]);

const { __ } = useTranslation();

const cachedSurveysCount = computed(
  () => props.surveys.filter((s) => Boolean(props.cachedTemplatesMap?.[s.name])).length
);
</script>
