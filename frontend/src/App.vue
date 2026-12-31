<template>
  <!-- FrappeUIProvider mounts the frappe-ui toast viewport, so toast.* calls render -->
  <FrappeUIProvider>
  <!-- isolate: the app's z-indexes (header, carousel arrows, section footer) stay in this layer, so
       frappe-ui's Dialogs, teleported to <body> after it, cover all of it. The toast list
       is outside this div, so a toast still shows above an open dialog. test/guards/dialog_layer.test.js
       No overflow here: #app clips sideways overflow, and a scroll container here would hold the
       sticky header (#141, test/guards/sticky_ancestors.test.js). -->
  <div class="isolate min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans select-none antialiased w-full max-w-full">
    <!-- Live Region for Screen Readers (WCAG 2.2 AA) -->
    <div id="omniquery-live-region" role="status" aria-live="polite" aria-atomic="true" class="sr-only">
      {{ s.liveAnnouncementText }}
    </div>

    <!-- 1. Sleek Native Mobile Header (At most 2 props; session & WAL injected) -->
    <CompactHeader
      ref="header"
      :surveyTitle="s.headerTitle"
      :showBack="Boolean(s.activeTemplate || s.activeProjectId)"
      @exit="s.onExit"
      @home="s.onHome"
      @open-wal="s.showWALDrawer = true"
      @cycle-text-size="s.cycleTextSize"
      @set-text-size="s.setTextSize"
      @toggle-audio="s.toggleAudio"
    />

    <!-- 2. Main View Container -->
    <main :class="['flex-1 w-full min-w-0 mx-auto p-3 sm:p-6 transition-all', s.activeProjectId ? 'max-w-4xl' : 'max-w-3xl', s.activeSection && !s.hasNoQuestions ? 'pb-0' : 'pb-24']">
      <!-- Why the microphone did not start, or stopped. frappe-ui's own dismiss control is named in English
           only, so a translated Button takes its place, in the same corner. It sits in the title: the
           actions slot would put it on a line of its own under the text. -->
      <Alert v-if="s.microphoneAlert" ref="microphoneMessage" class="mb-4" :theme="s.microphoneAlert.theme || 'red'" :description="s.microphoneAlert.description">
        <template #title>
          <span class="block pe-8">{{ s.microphoneAlert.title }}</span>
          <Button class="absolute end-1.5 top-1.5" variant="ghost" :icon="X" :label="s.__('Dismiss')" :title="s.__('Dismiss')" @click="dismissMicrophoneAlert" />
        </template>
      </Alert>

      <!-- The session ended while interviews wait in the queue: they upload once the surveyor signs in (#33) -->
      <Alert v-if="s.sessionAlert" class="mb-4" theme="amber" :title="s.sessionAlert.title" :description="s.sessionAlert.description">
        <template #actions>
          <Button variant="solid" :iconLeft="KeyRound" :label="s.__('Sign in')" @click="s.signIn()" />
        </template>
      </Alert>

      <!-- The server refused or failed, which is not the same as no connection (PR #109) -->
      <Alert v-if="s.catalogAlert" class="mb-4" :theme="s.catalogAlert.theme" :title="s.catalogAlert.title" :description="s.catalogAlert.description">
        <template #actions>
          <Button variant="solid" :label="s.__('Try again')" :loading="s.isRefreshingCatalog" @click="s.refreshCatalog()" />
        </template>
      </Alert>

      <!-- The server will not take this draft, so the interview would be refused at the end as well -->
      <Alert v-if="s.draftRefusalAlert" class="mb-4" theme="red" :title="s.draftRefusalAlert.title" :description="s.draftRefusalAlert.description" />

      <!-- The submit could not be stored on the device; the answers are still on screen (#32) -->
      <Alert v-if="s.submissionError" ref="submitMessage" class="mb-4" theme="red" :title="s.__('Interview not saved')" :description="s.submissionError">
        <template #actions>
          <Button variant="solid" :label="s.__('Try again')" :loading="s.isSubmitting" @click="s.submitForm()" />
        </template>
      </Alert>

      <!-- Loading State -->
      <div v-if="s.isLoading" class="min-h-[50vh] flex flex-col items-center justify-center p-8 text-center select-none">
        <div class="relative mb-3">
          <img :src="'/assets/omniquery/icons/desktop_icons/solid/omniquery.svg'" alt="OmniQuery" class="w-16 h-16 rounded-8 shadow-sm" onerror="this.onerror=null; this.src='/assets/omniquery/pwa/icon-192.png';" />
          <div class="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-slate-100 dark:border-slate-900" />
        </div>
        <h2 class="text-lg font-black text-slate-900 dark:text-white tracking-tight">OmniQuery</h2>
        <p class="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider mb-4">{{ s.__('Field intelligence platform') }}</p>
        <div class="flex items-center gap-2 text-slate-500 dark:text-slate-400 text-xs-semibold">
          <div class="animate-spin inline-block w-4 h-4 border-2 border-emerald-500 border-t-transparent rounded-full" />
          <span>{{ s.__('Loading surveys & workspace...') }}</span>
        </div>
      </div>

      <!-- Views read the session from provideSurveyApp() instead of taking props -->
      <SuccessView v-else-if="s.isSubmitted" />
      <NoQuestionsView v-else-if="s.hasNoQuestions" />
      <SurveyView v-else-if="s.activeSection" />

      <!-- Dedicated Project Page View -->
      <ProjectPage
        v-else-if="s.activeProjectId"
        :projectId="s.activeProjectId" :templates="s.availableTemplates" :cachedTemplatesMap="s.cachedTemplatesMap" :isOnline="s.isOnline"
        @back="s.closeProjectPage" @select-survey="s.selectSurvey" @download-survey="s.handleDownloadSurvey" @download-project-surveys="s.handleDownloadProjectSurveys"
      />

      <!-- Survey Catalog Hub & Surveyor KPI Dashboard View -->
      <CatalogView v-else />
    </main>

    <!-- frappe-ui Dialogs: focus trap, focus return, scroll lock and topmost-only Escape -->
    <Dialog v-model:open="s.showWALDrawer" :title="s.__('Offline sync queue')" size="md">
      <div class="space-y-4">
        <div class="tint-amber p-3.5 text-xs text-amber-900 dark:text-amber-200 space-y-1">
          <div class="font-extrabold flex items-center justify-between">
            <span>{{ s.__('{0} pending submissions saved on this device', [s.pendingWALCount]) }}</span>
          </div>
          <DialogDescription as="p" class="text-xs text-amber-800/80 dark:text-amber-300">
            {{ s.__('These records are saved safely on this device. When you are online, tap Sync all records now to upload them.') }}
          </DialogDescription>
        </div>
        <div class="space-y-2 pt-1">
          <Button
            v-bind="primaryButtonProps"
            size="lg"
            :iconLeft="Zap"
            :label="s.__('Sync all records now')"
            :disabled="!s.isOnline"
            class="w-full"
            @click="s.triggerSync"
          />
          <Button
            variant="outline"
            size="lg"
            :iconLeft="ClipboardList"
            :label="s.__('View saved responses')"
            class="w-full"
            @click="s.openRecoveryFromWALDrawer"
          />
        </div>
      </div>
    </Dialog>

    <Dialog v-model:open="s.showExitDialog" size="sm" bare>
      <div class="p-6 text-center space-y-4">
        <div class="w-13 h-13 rounded-8 mx-auto flex items-center justify-center text-3xl" :class="s.isGuest ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400' : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'">
          <KeyRound v-if="s.isGuest" class="w-7 h-7 text-emerald-600 dark:text-emerald-400" />
          <AlertTriangle v-else class="w-7 h-7 text-amber-600 dark:text-amber-400" />
        </div>
        <div class="space-y-1">
          <DialogTitle as="h3" class="text-base font-extrabold text-slate-900 dark:text-white">{{ s.isGuest ? s.__('Go to Login?') : s.__('Exit Survey?') }}</DialogTitle>
          <DialogDescription as="p" class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{{ s.isGuest ? s.__('Sign in with your OmniQuery account for full surveyor and management access.') : s.__('Your responses are saved in offline drafts. Return to the survey list?') }}</DialogDescription>
        </div>
        <div class="grid grid-cols-2 gap-2.5 pt-2">
          <!-- colour by variant and theme (test/guards/button_variants.test.js): a bg-* class lost to the
               Button's own background and left Exit as white text on light grey -->
          <Button variant="outline" size="md" class="w-full font-bold" :label="s.isGuest ? s.__('Stay Here') : s.__('Stay')" @click="s.showExitDialog = false" />
          <Button variant="solid" size="md" :theme="s.isGuest ? 'gray' : 'red'" class="w-full font-bold" :label="s.isGuest ? s.__('Login') : s.__('Exit')" @click="s.confirmExit" />
        </div>
      </div>
    </Dialog>

    <!-- Filled Forms Verification & Data Recovery Modal -->
    <FilledFormsModal :isOpen="s.showFilledFormsModal" :initialFilter="s.filledFormsInitialFilter" :isOnline="s.isOnline" :templates="s.availableTemplates" @close="s.showFilledFormsModal = false" @sync-all="s.triggerSync" @resume-draft="s.handleResumeDraftFromModal" @drafts-changed="s.loadActiveDrafts" />
  </div>
  </FrappeUIProvider>
</template>

<script setup>
import { useTemplateRef, watch } from "vue";
import { unrefElement } from "@vueuse/core";
import { Alert, Button, Dialog, FrappeUIProvider } from "frappe-ui";
import { DialogDescription, DialogTitle } from "reka-ui";
import { AlertTriangle, ClipboardList, KeyRound, X, Zap } from "lucide-vue-next";
import { primaryButtonProps } from "./utils/brandButton";
import { useRevealInPage } from "./composables/useRevealInPage";
import { provideSurveyApp } from "./composables/useSurveyApp";
import CompactHeader from "./components/header/CompactHeader.vue";
import ProjectPage from "./components/project/ProjectPage.vue";
import FilledFormsModal from "./components/dashboard/FilledFormsModal.vue";
import CatalogView from "./views/Catalog.vue";
import NoQuestionsView from "./views/NoQuestions.vue";
import SurveyView from "./views/Survey.vue";
import SuccessView from "./views/Success.vue";
import { useTheme } from "./utils/theme";

// reactive session: templates read s.isLoading as a value and writes like s.showWALDrawer = true land in the ref
const s = provideSurveyApp();
// Held for the app's lifetime, so "System" keeps following the device even with Settings closed
useTheme();

// Dismissing the microphone alert returns focus to the microphone that raised it, not to <body>
const header = useTemplateRef("header");
function dismissMicrophoneAlert() {
  s.dismissMicrophoneAlert();
  header.value?.focusMicrophone();
}

// These two answer a press on the header or the footer, which stay on screen wherever the page is
// scrolled to; the messages are at the top of it, so the page comes up to them. A recording that
// reached its limit, like the messages nobody pressed for, leaves the page where the surveyor is.
const revealInPage = useRevealInPage();
const microphoneMessage = useTemplateRef("microphoneMessage");
const submitMessage = useTemplateRef("submitMessage");
watch(() => s.microphoneAlert, (alert) => alert && !alert.theme && revealInPage(unrefElement(microphoneMessage)), { flush: "post" });
watch(() => s.submissionError, (error) => error && revealInPage(unrefElement(submitMessage)), { flush: "post" });
</script>
