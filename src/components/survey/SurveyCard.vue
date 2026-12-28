<template>
  <div class="card card-link p-5 flex flex-col gap-3">
    <div class="flex items-center justify-between gap-2">
      <component :is="headingLevel" class="text-base-bold sm:text-lg-bold text-slate-900 dark:text-white leading-snug min-w-0 break-words">
        {{ survey.title || survey.name }}
      </component>
      <span class="shrink-0 text-xs-medium text-slate-600 dark:text-slate-400">v{{ survey.version || 1 }}</span>
    </div>

    <div v-if="category || draftPercent !== null" class="flex items-center gap-2 flex-wrap">
      <Badge v-if="category" v-bind="pillProps('green')">{{ category }}</Badge>
      <Badge v-if="draftPercent !== null" v-bind="pillProps('amber')">
        <template #prefix><FileText /></template>
        {{ __('Draft') }}: {{ draftPercent }}%
      </Badge>
    </div>

    <p v-if="description" class="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">{{ description }}</p>

    <div class="mt-auto flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-700 flex-wrap gap-2">
      <span
        v-if="cached"
        class="inline-flex items-center gap-1.5 text-xs-bold text-emerald-700 dark:text-emerald-400"
        :title="__('Survey questions and schema downloaded in device memory')"
      >
        <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
        <span>{{ __('Offline ready') }} ({{ cached.questionCount }} {{ __('Q') }})</span>
      </span>
      <Button
        v-else-if="isOnline"
        v-bind="softButtonProps"
        size="md"
        :iconLeft="Download"
        :loading="downloading"
        :label="downloading ? __('Downloading...') : __('Download offline')"
        :title="__('Pre-cache survey questions so you can fill it without internet')"
        @click="$emit('download')"
      />
      <span v-else class="text-xs-medium text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
        <AlertTriangle class="w-3.5 h-3.5" aria-hidden="true" />
        <span>{{ __('Needs internet to download') }}</span>
      </span>

      <div class="flex items-center gap-2 flex-wrap">
        <Button
          v-if="offerStartNew"
          variant="subtle"
          size="lg"
          :iconLeft="Plus"
          :label="__('Start new')"
          :title="__('Start a fresh blank survey without discarding saved drafts')"
          @click="$emit('start-new')"
        />
        <Button
          v-bind="primaryButtonProps"
          size="lg"
          :iconRight="ArrowRight"
          :loading="loading"
          :label="loading ? __('Loading...') : startLabel || __('Start survey')"
          @click="$emit('start')"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from "vue";
import { Badge, Button } from "frappe-ui";
import { AlertTriangle, ArrowRight, Download, FileText, Plus } from "lucide-vue-next";
import { primaryButtonProps, softButtonProps } from "../../utils/brandButton";
import { pillProps } from "../../utils/pill";
import { useTranslation } from "../../composables/useTranslation";

// One survey to start or download: the home page and the project page both list these.
const props = defineProps({
  survey: { type: Object, required: true },
  headingLevel: { type: String, default: "h2" },
  // only what the page does not already say above the list
  description: { type: String, default: "" },
  // its entry in cachedTemplatesMap, once its questions are on this device
  cached: { type: Object, default: null },
  isOnline: { type: Boolean, default: true },
  downloading: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  // how far its saved draft is, or null for no draft badge
  draftPercent: { type: Number, default: null },
  startLabel: { type: String, default: "" },
  offerStartNew: { type: Boolean, default: false },
});

defineEmits(["start", "start-new", "download"]);

const { __ } = useTranslation();

// "All" is the DocType's word for no particular group, so it tells a surveyor nothing
const category = computed(() => (props.survey.target_category === "All" ? "" : props.survey.target_category));
</script>
