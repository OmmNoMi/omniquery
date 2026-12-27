<template>
  <div class="p-6 sm:p-8 text-center bg-white dark:bg-slate-900 rounded-8 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
    <div>
      <p class="text-xs-semibold sm:text-sm-semibold text-slate-600 dark:text-slate-400">{{ s.headerTitle }}</p>
      <!-- the section heading's id: a survey that opens puts focus here (showSurveyStart, #20) -->
      <h2
        id="section_heading"
        tabindex="-1"
        class="mt-1 text-lg sm:text-2xl font-extrabold text-slate-900 dark:text-white leading-snug rounded-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3"
      >
        {{ s.__('This survey has no questions yet') }}
      </h2>
      <p class="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto mt-1">
        {{ s.isGuest ? s.__('Ask the person who sent you this link to check the survey.') : s.__('Ask your project manager to add its questions. You can fill in another survey meanwhile.') }}
      </p>
    </div>
    <!-- the surveys list needs a login, so a guest gets no button to it -->
    <Button v-if="!s.isGuest" variant="solid" size="md" :label="s.__('All surveys')" @click="s.goHome()" />
  </div>
</template>

<script setup>
import { Button } from "frappe-ui";
import { useSurveySession } from "../composables/useSurveyApp";

const s = useSurveySession();
</script>
