<template>
  <div class="p-6 sm:p-8 card text-center space-y-4">
    <div v-if="s.submissionRefusal" class="w-16 h-16 tint-red rounded-full flex items-center justify-center mx-auto">
      <AlertTriangle class="w-8 h-8 text-rose-700 dark:text-rose-400" />
    </div>
    <div v-else class="w-16 h-16 bg-emerald-100 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mx-auto text-4xl-bold">
      <Check class="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
    </div>
    <div>
      <h2 class="text-2xl sm:text-3xl sm:font-extrabold font-extrabold text-slate-900 dark:text-white">
        {{ s.submissionRefusal ? __('Interview not accepted') : s.isServerFault ? __('Saved on this device') : s.isGuest ? __('Thank you') : __('Survey submitted') }}
      </h2>
      <p class="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto mt-1">
        {{ s.submissionRefusal ? __('The server refused this interview. All the answers are still on this device.') : s.isServerFault ? __('We will send it when the server is ready.') : s.isGuest ? __('Thank you for taking the time to complete this survey. Your response has been submitted successfully.') : s.isSubmissionSynced ? __('The interview has reached the server.') : __('Saved on this device. It is sent once you are online.') }}
      </p>
    </div>

    <!-- Survey response code / Reference ID Card -->
    <div class="max-w-md mx-auto inset-box p-4 text-left space-y-2.5">
      <div class="flex items-center justify-between text-xs-medium text-slate-500 dark:text-slate-400">
        <span class="uppercase tracking-wider text-xs-bold text-slate-600 dark:text-slate-300">
          {{ __('Survey response code') }}
        </span>
        <Button
          v-if="s.submittedResponseId"
          variant="ghost"
          size="md"
          :iconLeft="s.hasCopiedCode ? Check : ClipboardList"
          :label="s.hasCopiedCode ? __('Copied') : __('Copy Code')"
          @click="s.copyResponseCode()"
        />
      </div>

      <div class="flex items-center justify-between gap-2 card px-3.5 py-2.5">
        <code class="font-mono text-xs sm:text-sm sm:font-extrabold font-extrabold text-emerald-700 dark:text-emerald-400 select-all tracking-tight break-all">
          {{ s.submittedResponseId || __('Generating...') }}
        </code>
        <Badge v-bind="pillProps(status.theme)" class="shrink-0">
          <template #prefix><component :is="status.icon" /></template>
          {{ status.label }}
        </Badge>
      </div>

      <!-- Refused: a sync pass skips it until it is sent again from here or from Filled Forms -->
      <Alert v-if="s.submissionRefusal" theme="red" :title="__('Why it was refused')" :description="__(s.submissionRefusal.reason) || __('The server gave no reason.')">
        <template v-if="s.isOnline" #actions>
          <Button v-bind="primaryButtonProps" size="md" :loading="s.isSyncingSubmission" :label="__('Send again')" @click="s.handleSyncSubmittedNow()" />
        </template>
      </Alert>

      <!-- Direct Sync Action if in offline queue -->
      <div v-else-if="!s.isSubmissionSynced" class="flex items-center justify-between gap-2 tint-amber px-3 py-2 text-xs">
        <span class="text-amber-800 dark:text-amber-300 font-medium">
          {{ s.isOnline ? __('Waiting to upload to server') : __('Stored locally. Will auto-sync when online') }}
        </span>
        <Button
          v-if="s.isOnline"
          v-bind="primaryButtonProps"
          size="md"
          :iconLeft="Zap"
          :loading="s.isSyncingSubmission"
          :label="s.isSyncingSubmission ? __('Syncing...') : __('Sync Now')"
          class="shrink-0"
          @click="s.handleSyncSubmittedNow()"
        />
      </div>

      <div v-if="s.activeTemplate" class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
        <span class="truncate pr-2 flex items-center gap-1">
          <ClipboardList class="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
          <span class="truncate">{{ s.activeTemplate.title || s.activeTemplate.name }}</span>
        </span>
        <span class="shrink-0 font-mono">{{ s.submittedTimestamp || __('just now') }}</span>
      </div>
    </div>

    <div class="flex justify-center gap-3 pt-2">
      <Button
        v-bind="primaryButtonProps"
        size="lg"
        :iconLeft="Plus"
        :label="s.isGuest ? __('Fill again') : __('New response')"
        @click="s.resetSurvey()"
      />
      <Button
        v-if="!s.isGuest"
        variant="outline"
        size="lg"
        :label="__('All surveys')"
        @click="s.goHome()"
      />
    </div>
  </div>
</template>

<script setup>
import { computed } from "vue";
import { Alert, Badge, Button } from "frappe-ui";
import { AlertTriangle, Check, ClipboardList, Plus, Zap } from "lucide-vue-next";
import { primaryButtonProps } from "../utils/brandButton";
import { pillProps } from "../utils/pill";
import { useTranslation } from "../composables/useTranslation";
import { useSurveySession } from "../composables/useSurveyApp";

const s = useSurveySession();
const { __ } = useTranslation();

const status = computed(() => {
  if (s.submissionRefusal) return { theme: "red", icon: AlertTriangle, label: __("Refused") };
  return s.isSubmissionSynced ? { theme: "green", icon: Check, label: __("Synced") } : { theme: "amber", icon: Zap, label: __("Queued") };
});
</script>
