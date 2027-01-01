import { ref, computed, watch, watchEffect, nextTick, onMounted, onBeforeUnmount, provide, inject, reactive } from "vue";
import { useRouter } from "vue-router";
import { call, toast } from "frappe-ui";
import { usePreferredReducedMotion, useTimeoutFn, watchDebounced } from "@vueuse/core";
import { db, mine, SYNCED, NOT_SYNCED } from "../services/db";
import { claimAnswerFiles } from "../services/answerFiles";
import { useSurvey } from "./useSurvey";
import { useWAL, syncCall } from "./useWAL";
import { useGPS } from "./useGPS";
import { useTextScale } from "./useTextScale";
import { useTranslation } from "./useTranslation";
import { useAudioRecorder } from "./useAudioRecorder";
import { copyText } from "../utils/copyText";
import { buildResponsePayload, draftStored, isAnswered } from "../utils/responsePayload";
import { surveyorAnswers } from "../utils/dateRules";
import { staleDependentAnswers } from "../utils/cascadingOptions";
import { layoutQuestions } from "../utils/questionLayout";
import { focusInPlace, useRevealInPage } from "./useRevealInPage";
import { bootRoute, catalogRoute, projectRoute, surveyRoute } from "../router";
import { appSetting } from "../utils/appSettings";

const LOGIN_URL = "/login?redirect-to=/omniquery";

// exported so component tests can provide a stand-in session or context
export const SURVEY_SESSION = Symbol("surveySession");
export const OMNIQUERY_CONTEXT = Symbol("omniqueryContext");

// App.vue calls this once. Views read the session with useSurveySession(), the header reads the
// shared context with useOmniqueryContext(). reactive() unwraps the refs, so templates read
// s.isLoading as a boolean and s.showWALDrawer = true writes the ref (#46)
export function provideSurveyApp() {
  const app = useSurveyApp();
  provide(OMNIQUERY_CONTEXT, app.omniqueryContext);
  const session = reactive(app);
  provide(SURVEY_SESSION, session);
  return session;
}

function injectOrThrow(key, name) {
  const value = inject(key, null);
  // a missing provider must fail loudly: falling back to "online, 0 pending" would lie offline
  if (!value) throw new Error(`${name} used outside App.vue; call provideSurveyApp() first`);
  return value;
}

export function useSurveySession() {
  return injectOrThrow(SURVEY_SESSION, "useSurveySession");
}

// isOnline, pendingWALCount, textSize, progressPercent, isRecording, isAudioPaused, canRecord and hasNoQuestions, as refs
export function useOmniqueryContext() {
  return injectOrThrow(OMNIQUERY_CONTEXT, "useOmniqueryContext");
}

export function useSurveyApp() {
  const router = useRouter();
  // Opening a page adds an entry, and the browser may put its scroll position back on Back
  function openRoute(route) {
    window.history.scrollRestoration = "auto";
    return router.push(route);
  }

  const autoAdvance = ref(true);
  const isFocusMode = ref(false);
  const focusQuestionIndex = ref(0);

  const showExitDialog = ref(false);
  const liveAnnouncementText = ref("");

  function announce(message) {
    liveAnnouncementText.value = message;
  }

  const { __, dateLocale, surveyText, getQuestionLabel, getSectionTitle, setSupportedLanguages } = useTranslation();
  const { textSize, cycleTextSize, setTextSize } = useTextScale();
  const { isOnline, isSyncing, pendingWALCount, unsentFileCount, quarantinedWALCount, needsLogin, queueWAL, syncWAL, forceSyncAll, syncPendingAudio, getWalQueueItems, retryQuarantinedEntry } = useWAL();
  const { gpsStatus, gpsReport, captureGPS, restoreGPS } = useGPS();
  const { state: audioState, isRecording, isPaused: isAudioPaused, toggleAudio, stopRecording, discardAudio, onRecordingLimit, saveAudioForResponse } = useAudioRecorder();

  const {
    activeTemplate,
    activeSectionIndex,
    availableTemplates,
    isUnassigned,
    catalogFailure,
    surveyFailure,
    resumedDraft,
    sections,
    activeSection,
    hasNoQuestions,
    activeQuestions,
    sectionGrids,
    questionsByCode,
    responses,
    validationErrors,
    isSubmitting,
    isSubmitted,
    currentDraftId,
    activeDrafts,
    allDrafts,
    loadActiveDrafts,
    loadAvailableTemplates,
    loadTemplate,
    versionInUse,
    cancelLoad,
    saveDraftLocally,
    generateSurveyId,
    isQuestionVisible,
    isFullForm,
    toggleFullForm,
    isSectionComplete,
    validateCurrentSection,
    isRequiredAndMissing,
    nextSection,
    prevSection,
    cachedTemplatesMap,
    refreshCachedTemplatesMap,
    downloadSurveyForOffline,
    downloadProjectSurveysForOffline,
  } = useSurvey();

  const isLoading = ref(true);
  const loadingSurveyId = ref("");
  const downloadingSurveyId = ref("");

  // Call on every way out of a survey, or one still waiting on the server opens over the next page
  function stopOpening() {
    cancelLoad();
    loadingSurveyId.value = "";
  }

  // What to tell a surveyor whose device could not get a survey: only "network" is about their connection
  const SURVEY_FAILURES = {
    // a guest has no supervisor to ask, but may have an account that can open it
    refused: () =>
      isGuest.value
        ? __("This survey is not open to everyone. Sign in to open it.")
        : __("You do not have access to this survey. Ask your supervisor."),
    signin: () => __("Your session has ended. Sign in again to get this survey."),
    server: () => __("The server could not send this survey. Try again in a few minutes."),
    network: () => __("This survey is not yet downloaded on your device. Please connect to the internet once to download it."),
  };
  const warnNoSurvey = () => toast.warning((SURVEY_FAILURES[surveyFailure.value] || SURVEY_FAILURES.network)());

  async function handleDownloadSurvey(surveyId) {
    if (!surveyId) return;
    downloadingSurveyId.value = surveyId;
    try {
      if (!(await downloadSurveyForOffline(surveyId))) warnNoSurvey();
    } catch (e) {
      console.warn("Failed downloading survey offline:", e);
    } finally {
      downloadingSurveyId.value = "";
    }
  }

  async function handleDownloadProjectSurveys(projectId) {
    if (!projectId) return;
    try {
      const { downloaded, total } = await downloadProjectSurveysForOffline(projectId);
      if (downloaded < total) toast.warning(__("{0} of {1} surveys were not downloaded. Try again when you have a good connection.", [total - downloaded, total]));
    } catch (e) {
      console.warn("Failed downloading project surveys:", e);
    }
  }

  const showWALDrawer = ref(false);
  // lives here, not in Catalog, so the search survives opening a survey and coming back
  const searchQuery = ref("");

  const selectedProject = ref("ALL");
  if (typeof localStorage !== "undefined") {
    const savedProj = localStorage.getItem("omniquery_selected_project");
    if (savedProj) selectedProject.value = savedProj;
  }

  const activeProjectId = ref("");

  const isGuest = computed(() => {
    if (typeof window === "undefined") return true;
    const user = (window.frappe && (window.frappe.user || (window.frappe.session && window.frappe.session.user))) || "Guest";
    return user === "Guest";
  });

  const activeProjectTitle = computed(() => {
    if (!activeProjectId.value) return "";
    const match = availableTemplates.value.find(
      (t) =>
        t.project === activeProjectId.value ||
        t.project_name === activeProjectId.value ||
        t.name === activeProjectId.value
    );
    return match?.project_name || activeProjectId.value;
  });

  function openProjectPage(projectIdOrData) {
    const pId =
      typeof projectIdOrData === "string"
        ? projectIdOrData
        : projectIdOrData?.name || projectIdOrData?.id || projectIdOrData?.project_name || selectedProject.value;
    stopOpening();
    activeProjectId.value = pId;
    activeTemplate.value = null;
    openRoute(projectRoute(pId));
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function closeProjectPage() {
    stopOpening();
    activeProjectId.value = "";
    openRoute(catalogRoute());
  }

  const showFilledFormsModal = ref(false);
  const filledFormsInitialFilter = ref("all");

  function openFilteredFilledForms(filter = "all") {
    filledFormsInitialFilter.value = filter;
    showFilledFormsModal.value = true;
  }

  // The drawer's button goes away with the drawer, so hand focus back to whatever opened the
  // drawer first: the dialog then returns focus there when it closes (#56)
  let walDrawerOpener = null;
  watch(showWALDrawer, (open) => {
    if (open) walDrawerOpener = document.activeElement;
  });

  function openRecoveryFromWALDrawer() {
    showWALDrawer.value = false;
    walDrawerOpener?.focus?.();
    openFilteredFilledForms("all");
  }

  function handleResumeDraftFromModal(templateName, draftId) {
    showFilledFormsModal.value = false;
    selectSurvey(templateName, { draftId });
  }

  const submittedResponseId = ref("");
  // why the last submit failed, shown over the survey with a Try again
  const submissionError = ref("");
  const submittedTimestamp = ref("");
  // shows "Copied" on the button for two seconds
  const hasCopiedCode = ref(false);
  const { start: resetCopiedCode } = useTimeoutFn(() => (hasCopiedCode.value = false), 2000, { immediate: false });
  const isSubmissionSynced = ref(false);
  const isSyncingSubmission = ref(false);
  // the submitted interview's queue entry once it is held for review: { wal_id, reason }
  const submissionRefusal = ref(null);
  // the server broke on the submitted interview: nothing is wrong with it, and the queue keeps trying
  const isServerFault = ref(false);

  // What became of the submitted interview, from its own queue entry and row: a pass also sends other
  // interviews, so its count says nothing about this one
  async function readSubmissionState() {
    const id = submittedResponseId.value;
    if (!id) return;
    const [row, items] = await Promise.all([db.responses.get(id), getWalQueueItems()]);
    if (id !== submittedResponseId.value) return;
    const entry = items.find((item) => item.idempotency_key === id);
    isSubmissionSynced.value = !entry && row?.synced === SYNCED;
    submissionRefusal.value = entry?.status === "quarantined" ? { wal_id: entry.wal_id, reason: entry.quarantine_reason } : null;
    isServerFault.value = Boolean(entry?.status === "pending" && entry.server_fault);
  }

  // the queue's own passes, and Retry Sync in Filled Forms, change it while the last page is open
  // a pass the server broke on leaves both counts as they were, so its end is watched too
  watch([pendingWALCount, quarantinedWALCount, isSyncing], () => {
    if (isSubmitted.value) readSubmissionState().catch((e) => console.warn("Could not read the submitted interview:", e));
  });

  async function handleSyncSubmittedNow() {
    if (isSyncingSubmission.value || !isOnline.value) return;
    isSyncingSubmission.value = true;
    try {
      // a pass sends only pending entries, so a refused interview has to go back in the queue first
      if (submissionRefusal.value) await retryQuarantinedEntry(submissionRefusal.value.wal_id);
      else await syncWAL({ asked: true });
      await readSubmissionState();
      if (isSubmissionSynced.value) {
        toast.success(__("Survey synced to server successfully!"));
      } else if (submissionRefusal.value) {
        toast.error(__("The server refused this interview again."));
      } else {
        toast.warning(__("Not uploaded yet. The interview is kept on this device and will be sent later."));
      }
    } catch (e) {
      toast.error(__("Sync failed: {0}", [e.message || e]));
    } finally {
      isSyncingSubmission.value = false;
    }
  }

  async function copyResponseCode() {
    if (!submittedResponseId.value) return;
    try {
      await copyText(submittedResponseId.value);
      hasCopiedCode.value = true;
      resetCopiedCode();
      toast.success(__("Response code copied"));
    } catch (e) {
      toast.error(__("Could not copy: {0}", [e.message || e]));
    }
  }

  async function restoreSubmittedResponseId() {
    if (submittedResponseId.value) return;
    try {
      const tmplName = activeTemplate.value?.name || activeTemplate.value?.template_name;
      if (!tmplName) return;
      const latest = await db.responses
        .where("template_name")
        .equals(tmplName)
        .filter(mine)
        .reverse()
        .sortBy("updated_at");
      if (latest && latest.length > 0) {
        submittedResponseId.value = latest[0].response_uid;
        submittedTimestamp.value = new Date(latest[0].updated_at || Date.now()).toLocaleTimeString(dateLocale.value, { hour: '2-digit', minute: '2-digit' });
      }
    } catch (e) {
      console.warn("Could not read the last submitted response:", e);
    }
  }

  watch(isSubmitted, (val) => {
    if (val) {
      restoreSubmittedResponseId();
    }
  });

  const progressPercent = computed(() => {
    if (!activeTemplate.value) return 0;
    // a question the answers so far leave out is not waiting for one
    const questions = (activeTemplate.value.questions || []).filter(isQuestionVisible);
    if (!questions.length) return 0;
    let filled = 0;
    for (const q of questions) {
      if (isAnswered(responses.value[q.question_code])) filled++;
    }
    return Math.round((filled / questions.length) * 100);
  });

  // someone in no project with no public survey to fill has no catalog to show (#57)
  const showCatalog = computed(() => !isUnassigned.value || availableTemplates.value.length > 0);

  const surveyName = (survey) => survey?.name || survey?.template_name;
  // The survey on the page, which for a link to a replaced version is the version in use
  const openSurveyName = () => surveyName(activeTemplate.value);
  // Left in the instant between a survey opening and its address being set
  const leftAlready = (opened) => openSurveyName() !== surveyName(opened);

  // Shows a route without adding a history entry: the first page, and Back or Forward (#38).
  // `place` is where in a survey the entry was left (placeInSurvey).
  // Resolves to whether it opened a survey the surveyor is still on
  async function showRoute({ name, params }, place) {
    stopOpening();
    // Back from the success screen: the next survey opened is not the one just submitted
    if (isSubmitted.value) {
      activeTemplate.value = null;
      isSubmitted.value = false;
    }
    if (name === "project") {
      activeProjectId.value = params.projectId;
      activeTemplate.value = null;
    } else if (name === "survey") {
      activeProjectId.value = "";
      const opened = await loadTemplate(params.surveyName, { leftDraftId: place?.draftId });
      if (opened === null) warnNoSurvey();
      if (!opened || leftAlready(opened)) return false;
      if (openSurveyName() !== params.surveyName) await router.replace(surveyRoute(openSurveyName()));
      // the interview this entry was left in, saved as a draft, goes back to the entry's section
      const resumed = Boolean(place?.draftId) && place.draftId === currentDraftId.value;
      sectionStep = resumed ? place.step : 0;
      if (resumed) walkToSection(place.section);
      return true;
    } else {
      activeProjectId.value = "";
      activeTemplate.value = null;
      await loadAvailableTemplates();
    }
    return false;
  }

  async function init() {
    isLoading.value = true;
    await Promise.all([loadAvailableTemplates(), router.isReady()]);
    // so Back to this first entry shows it, the address carries the name the server resolved
    await router.replace(bootRoute(window.frappe, router.currentRoute.value));
    const route = router.currentRoute.value;
    // a page reloaded partway through a survey keeps its entry's section
    const surveyOpened = route.name !== "catalog" && (await showRoute(route, window.history.state));
    isLoading.value = false;
    // after the spinner goes: the survey is not on the page while it shows
    if (surveyOpened) showSurveyStart();
  }

  watch(activeTemplate, (tmpl, before) => {
    if (!tmpl) {
      setSupportedLanguages(null);
      return;
    }
    // the languages this survey is offered in, its template's or its project's (a template compiled
    // before they existed carries none, and is in English)
    setSupportedLanguages(tmpl.supported_languages, tmpl.default_language);
    // loadTemplate shows the cached copy and then the server's: that refresh of the open survey keeps
    // the surveyor's place and settings, and is not announced a second time
    if (before && (before.name || before.template_name) === (tmpl.name || tmpl.template_name)) return;
    autoAdvance.value = tmpl.auto_advance !== false;
    if (tmpl.presentation_mode === "One-by-One Focus Popup") {
      isFocusMode.value = true;
      focusQuestionIndex.value = 0;
    }
    announce(`${__('Loaded survey')}: ${tmpl.title || tmpl.name}`);
  });

  // the open section's title as its card shows it, in the survey's language (#165)
  const activeSectionTitle = computed(() => getSectionTitle(activeSection.value) || activeSection.value?.section_code || "");

  watch(activeSectionIndex, (idx) => {
    if (activeSection.value && sections.value.length > 0) {
      announce(`${__('Section')} ${idx + 1} ${__('of')} ${sections.value.length}: ${activeSectionTitle.value}`);
    }
  });

  const displayQuestionItems = computed(() => layoutQuestions(activeQuestions.value || [], { __: surveyText, getQuestionLabel }));

  // the one write path for answers, from plain, grouped, matrix and focus-mode questions alike. It
  // also clears an answer the change made invalid, such as a Block that is not in the new District,
  // whether or not that question is on screen (#24); restoring a draft does not come through here.
  // A changed answer drops its own section error, so a card never shows an error beside a new
  // answer; Next checks the section again (#23).
  function setResponse(code, value) {
    responses.value[code] = value;
    delete validationErrors.value[code];
    const questions = (activeTemplate.value && activeTemplate.value.questions) || [];
    for (const [child, answer] of Object.entries(staleDependentAnswers(questions, responses.value, code))) {
      if (answer === undefined) delete responses.value[child];
      else responses.value[child] = answer;
    }
  }

  function toggleFocusMode() {
    if (isFocusMode.value) {
      isFocusMode.value = false;
    } else {
      openFocusMode();
    }
  }

  function openFocusMode() {
    const firstUnanswered = activeQuestions.value.findIndex(
      (q) => !isAnswered(responses.value[q.question_code])
    );
    focusQuestionIndex.value = firstUnanswered >= 0 ? firstUnanswered : 0;
    isFocusMode.value = true;
  }

  // An answer moves the page on only with auto-advance on. Enter, which the keyboard labels Next,
  // always moves on (goToNextQuestion), whatever auto-advance says.
  function onQuestionAnswered(currentQuestion) {
    if (autoAdvance.value) goToNextQuestion(currentQuestion);
  }

  function goToNextQuestion(currentQuestion) {
    const qCode = currentQuestion ? (currentQuestion.question_code || currentQuestion.code) : null;
    if (!qCode) return;
    const currentIdx = activeQuestions.value.findIndex(
      (q) => q.question_code === qCode
    );
    if (currentIdx >= 0 && currentIdx < activeQuestions.value.length - 1) {
      const nextQ = activeQuestions.value[currentIdx + 1];
      scrollAndHighlightQuestion(nextQ.question_code, cardCode(qCode));
    }
  }

  const reducedMotion = usePreferredReducedMotion();
  const revealInPage = useRevealInPage();

  // the control a question card is answered with, or the one it says to start from (a matrix's
  // years). A location is answered with a plain button, marked data-answer-button
  const answerControl = (card) =>
    card.querySelector("[data-card-entry]") ||
    card.querySelector("input[data-search-input]") ||
    card.querySelector("input:not([type=hidden]):not([disabled]), select, textarea, button[role='radio'][aria-checked='true'], button[role='checkbox'][aria-checked='true'], button[role='radio'], button[role='checkbox'], button[data-answer-button], [role='combobox'], [tabindex='0']");

  // fromCode: the card just answered, when moving on from one. A surveyor who has gone somewhere else
  // before the move comes stays there, or their next key press lands in another question.
  const { start: scheduleMove } = useTimeoutFn(
    (code, fromCode, focusedThen) => {
      const el = document.getElementById("qc_" + code);
      if (!el) return;
      const focused = document.activeElement;
      const moved = focused && focused !== document.body && focused !== focusedThen;
      if (fromCode && moved && !document.getElementById("qc_" + fromCode)?.contains(focused)) return;
      el.scrollIntoView({ behavior: reducedMotion.value === "reduce" ? "auto" : "smooth", block: "start" });
      answerControl(el)?.focus({ preventScroll: true });
    },
    100,
    { immediate: false }
  );
  function scrollAndHighlightQuestion(code, fromCode) {
    scheduleMove(code, fromCode, document.activeElement);
  }

  // Finish on a section's last question passes only a section that passes validation, as Next and
  // Submit on the page do. The watcher below starts a new section at its first question, and the last
  // section returns to the page, where Submit is. When it does not pass, focus mode goes to the first
  // question that still needs the surveyor, where its error shows (#155).
  function onFocusModeFinishSection() {
    const isLast = activeSectionIndex.value >= sections.value.length - 1;
    const passed = isLast ? validateCurrentSection() : goToNextSection();
    scheduleDraftSaveAndSync();
    if (!passed) showFirstPendingQuestion();
    else if (isLast) isFocusMode.value = false;
  }

  // Focus mode shows activeQuestions[focusQuestionIndex]. When that list changes within a section
  // (Full Form toggled, an answer showing or hiding questions) it stays on its question, or else the
  // next one still shown, or the last. A new section or survey starts at its first question, and a
  // move made in the same change stands. A section with nothing to show closes focus mode, so
  // isFocusMode never claims a dialog that shows nothing (#154); with no survey open the mode stays
  // on for the next one. The index is watched with the list so `was` pairs the old list with the old
  // index. Pre-flush, so focus mode never renders a stale index.
  watch([activeQuestions, focusQuestionIndex], ([questions, index], [before, indexBefore]) => {
    if (!isFocusMode.value || !activeTemplate.value) return;
    if (!questions.length) {
      isFocusMode.value = false;
      return;
    }
    const was = before[indexBefore];
    if (index !== indexBefore || (was && questions[index] === was)) return;
    const position = new Map(activeTemplate.value.questions.map((q, i) => [q.question_code, i]));
    const at = was && was.section_code === questions[0].section_code ? position.get(was.question_code) : undefined;
    if (at === undefined) {
      focusQuestionIndex.value = 0;
      return;
    }
    const next = questions.findIndex((q) => position.get(q.question_code) >= at);
    focusQuestionIndex.value = next >= 0 ? next : questions.length - 1;
  });

  function onExit() {
    if (isGuest.value) {
      showExitDialog.value = true;
    } else if (activeTemplate.value && !hasNoQuestions.value) {
      showExitDialog.value = true;
    } else if (activeProjectId.value) {
      closeProjectPage();
    } else {
      goHome();
    }
  }

  function onHome() {
    if (isGuest.value) {
      showExitDialog.value = true;
    } else if (activeTemplate.value && !hasNoQuestions.value) {
      showExitDialog.value = true;
    } else {
      goHome();
    }
  }

  function signIn() {
    window.location.href = LOGIN_URL;
  }

  function confirmExit() {
    showExitDialog.value = false;
    if (isGuest.value) {
      signIn();
      return;
    }
    goHome();
  }

  let draftSyncTimer = null;
  const isSyncingDraft = ref(false);
  // the draft the server will not take: { id, reason }. Told while the survey is being filled, not
  // only once it is submitted
  const refusedDraft = ref(null);
  const draftRefusalAlert = computed(() => {
    if (!refusedDraft.value || isSubmitted.value || !activeTemplate.value || refusedDraft.value.id !== currentDraftId.value) return null;
    return { title: __("The server is not accepting this interview"), description: __(refusedDraft.value.reason) };
  });

  // The alert is at the top of the page, so the first refusal also shows a toast where the surveyor is
  function noteDraftReply(responseId, res) {
    if (res?.status !== "REJECTED") {
      if (refusedDraft.value?.id === responseId) refusedDraft.value = null;
      return;
    }
    const isNew = refusedDraft.value?.id !== responseId;
    refusedDraft.value = { id: responseId, reason: res.error || "" };
    if (isNew && draftRefusalAlert.value) toast.error(draftRefusalAlert.value.title);
  }

  // the survey on screen, or nothing once it is submitted
  function openDraft() {
    if (isSubmitted.value) return {};
    return { template: activeTemplate.value, responses: responses.value, responseId: currentDraftId.value };
  }

  // Sends a draft to the server and marks it synced only when the server stored it. A draft that
  // is not marked stays for syncAllDrafts to send when the device is next online.
  async function syncDraftToServer(draft = openDraft()) {
    const { template, responses: answers, responseId } = draft;
    if (!isOnline.value || !template || !responseId) return false;
    const payload = buildResponsePayload({ template, responses: answers, responseId, gps: gpsReport.value });
    const untouched = surveyorAnswers(answers, template.questions).length === 0;

    try {
      // a saved draft had answers once: it goes even with none left, or the server keeps the old ones (#128)
      if (untouched && !(await db.responses.get(responseId))) return false;
      isSyncingDraft.value = true;
      const res = await syncCall("omniquery.api.sync.sync_draft", { draft: payload });
      noteDraftReply(responseId, res);
      if (!draftStored(res)) {
        console.warn("Draft not stored on the server:", res);
        return false;
      }
      await db.responses.update(responseId, { synced: SYNCED });
      return true;
    } catch (e) {
      console.warn("In-flight draft sync non-critical warning:", e);
      return false;
    } finally {
      isSyncingDraft.value = false;
    }
  }

  function scheduleDraftSaveAndSync() {
    // a debounced save landing mid-submit would write the submitted interview back as a draft
    if (!activeTemplate.value || isSubmitted.value || isSubmitting.value) return;
    saveDraftLocally(progressPercent.value, gpsReport.value);
    if (draftSyncTimer) clearTimeout(draftSyncTimer);
    draftSyncTimer = setTimeout(() => {
      syncDraftToServer();
    }, 1200);
  }

  // Typing saves once the surveyor pauses, not on every key (#34). Leaving, changing section and
  // submitting save straight away, so the pause never loses an answer.
  watchDebounced([responses, gpsReport], scheduleDraftSaveAndSync, { debounce: 300, deep: true });

  async function goHome() {
    if (isGuest.value) {
      signIn();
      return;
    }
    stopOpening();
    if (draftSyncTimer) {
      clearTimeout(draftSyncTimer);
      draftSyncTimer = null;
    }
    // Take the survey being left before the reset below empties it; a debounced sync would read
    // the emptied state, so the last answers never reached the server (#35).
    const leaving = openDraft();
    let leavingSync = null;
    if (leaving.template) {
      await saveDraftLocally(progressPercent.value, gpsReport.value);
      // saving gives a draft that had no id its id
      leavingSync = syncDraftToServer({ ...leaving, responseId: currentDraftId.value });
    }
    activeTemplate.value = null;
    activeProjectId.value = "";
    activeSectionIndex.value = 0;
    isSubmitted.value = false;
    submissionError.value = "";
    isSubmissionSynced.value = false;
    currentDraftId.value = "";
    responses.value = {};
    openRoute(catalogRoute());
    await Promise.all([loadAvailableTemplates(), leavingSync]);
  }

  async function selectSurvey(surveyName, options = {}) {
    activeProjectId.value = "";
    loadingSurveyId.value = surveyName;
    const tmpl = await loadTemplate(surveyName, options);
    if (tmpl === undefined) return; // left meanwhile, or another survey is opening
    loadingSurveyId.value = "";
    if (!tmpl) {
      warnNoSurvey();
      return;
    }
    if (leftAlready(tmpl)) return;
    openRoute(surveyRoute(openSurveyName()));
    sectionStep = 0;
    showSurveyStart();
  }

  // Where a surveyor lands on a survey they open, by Start, Resume, a link or Back/Forward (#20):
  // at the top of the page, not the catalog's scroll position. A resumed draft puts focus on its
  // first required question still unanswered; a new survey, or a draft with nothing left to
  // answer here, on the section heading. A one-by-one survey's focus-mode dialog keeps focus in
  // itself. Call it straight after the survey loads: the answers are then only the draft's,
  // before any question card fills in its own.
  async function showSurveyStart() {
    const resumed = surveyorAnswers(responses.value, activeTemplate.value?.questions).length > 0;
    await nextTick();
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    const pendingCode = resumed && firstPendingCardCode();
    if (pendingCode) scrollAndHighlightQuestion(pendingCode);
    else document.getElementById("section_heading")?.focus({ preventScroll: true });
  }

  async function saveOfflineRecord() {
    if (draftSyncTimer) clearTimeout(draftSyncTimer);
    const tmplName = activeTemplate.value.name || activeTemplate.value.template_name;
    const draftKey = currentDraftId.value || generateSurveyId();
    submittedResponseId.value = draftKey;
    isSubmissionSynced.value = false;
    submissionRefusal.value = null;
    isServerFault.value = false;
    submittedTimestamp.value = new Date().toLocaleTimeString(dateLocale.value, { hour: "2-digit", minute: "2-digit" });

    const payload = buildResponsePayload({
      template: activeTemplate.value,
      responses: responses.value,
      responseId: draftKey,
      gps: gpsReport.value,
    });

    try {
      // created_at is the draft's own when there was one: db.js keeps it
      await db.responses.put({
        response_uid: draftKey,
        template_name: tmplName,
        title: activeTemplate.value.title || tmplName,
        response_title_format: activeTemplate.value.response_title_format || "{respondent_name} - {village_gp} ({enterprise_name})",
        responses: JSON.parse(JSON.stringify(responses.value)),
        active_section_index: activeSectionIndex.value,
        progress_percent: 100,
        status: "Submitted",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        synced: NOT_SYNCED,
      });
      await claimAnswerFiles(draftKey, responses.value);
      await loadActiveDrafts();
    } catch (e) {
      // the queue entry below still carries the interview
      console.warn("Failed to save the submitted response locally:", e);
    }

    // throws when the queue cannot be written: submitForm then keeps the survey open (#32)
    await queueWAL("OmniQuery Response", payload, false);
    if (isOnline.value) {
      await syncWAL();
      await readSubmissionState();
      if (isSubmissionSynced.value) {
        // syncPendingAudio logs its own failures and leaves the audio queued
        await syncPendingAudio(draftKey);
        toast.success(__("Survey synced to server successfully!"));
      }
    }
  }

  // Where in the section the first question that still needs the surveyor is: one with a validation
  // error, or one isRequiredAndMissing, which also finds it on a resumed draft before any validation.
  function firstPendingIndex() {
    return activeQuestions.value.findIndex(
      (q) => Boolean(validationErrors.value[q.question_code]) || isRequiredAndMissing(q)
    );
  }

  // The card of that question on the page. A grouped question's card is its group's.
  function firstPendingCardCode() {
    const firstPending = activeQuestions.value[firstPendingIndex()];
    return firstPending ? cardCode(firstPending.question_code) : null;
  }

  // the card a question is drawn on: its group's, for a question in one
  function cardCode(code) {
    const groupItem = displayQuestionItems.value.find(
      (item) => item.type === "group" && item.questions.some((q) => q.question_code === code)
    );
    return groupItem ? groupItem.group_code : code;
  }

  function scrollToFirstPendingQuestion() {
    const code = firstPendingCardCode();
    if (code) scrollAndHighlightQuestion(code);
  }

  // The first question that stops the surveyor moving on, on the page or in focus mode
  function showFirstPendingQuestion() {
    if (!isFocusMode.value) return scrollToFirstPendingQuestion();
    const at = firstPendingIndex();
    if (at >= 0) focusQuestionIndex.value = at;
  }

  // Sections and the browser's Back and Forward. Next adds a history entry, so Back returns to the
  // section before instead of leaving the survey. Previous goes back over that entry rather than
  // adding one, so the entries always run in section order and Back never goes to a later section.
  // sectionStep is how many of this survey's entries come before the one shown.
  // Every section has the survey's address; what tells the entries apart is in history.state.
  let sectionStep = 0;

  const placeInSurvey = () => ({
    draftId: currentDraftId.value,
    section: activeSection.value?.section_code,
    step: sectionStep,
  });
  // On the entry shown. vue-router keeps its own keys in history.state, so add to them, as its guide
  // says to; its replace() would land after the push that may follow
  const keepPlace = (place) => window.history.replaceState({ ...window.history.state, ...place }, "");

  function goToNextSection() {
    const left = placeInSurvey();
    if (!nextSection()) return false;
    keepPlace(left);
    sectionStep += 1;
    // The surveyor lands on a section's first question, so the browser must not scroll back to where
    // they left it. Set before the push, it covers the section being left and the new one.
    window.history.scrollRestoration = "manual";
    // force: vue-router skips a push to the address it is already on
    router.push({ path: router.currentRoute.value.path, state: placeInSurvey(), force: true });
    showSectionStart();
    return true;
  }

  function goToPreviousSection() {
    if (!prevSection()) return;
    if (sectionStep > 0) {
      sectionStep -= 1;
      router.back(); // onHistoryMove finds the section already shown
    } else {
      keepPlace(placeInSurvey()); // a draft resumed partway has no entry for an earlier section
    }
    showSectionStart();
  }

  // Goes section by section, as the surveyor would: forward only past sections that pass validation
  function walkToSection(code) {
    const target = sections.value.findIndex((section) => section.section_code === code);
    if (target < 0) return true;
    while (activeSectionIndex.value > target && prevSection());
    while (activeSectionIndex.value < target) if (!nextSection()) return false;
    return true;
  }

  // Back or Forward within the interview on screen: its answers stay as they are
  function showSectionEntry(place) {
    const from = activeSectionIndex.value;
    const arrived = place.step === sectionStep || walkToSection(place.section);
    sectionStep = place.step;
    keepPlace(placeInSurvey()); // a section since hidden, or not reached, is not where this is
    if (activeSectionIndex.value !== from) {
      scheduleDraftSaveAndSync();
      if (arrived) showSectionStart();
    }
    if (!arrived) showFirstPendingQuestion();
  }

  // Where a surveyor lands when the section changes: at the top of the page, on the first question,
  // not on the Next button they pressed. A section with nothing to answer puts them on its heading.
  // Focus mode has its own first question.
  async function showSectionStart() {
    await nextTick();
    // the only scroll of a section change: a smooth one still running can land after this one
    const scrollToTop = () => window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    if (isFocusMode.value) return scrollToTop();
    const controls = Array.from(document.querySelectorAll("[data-question-card], [data-matrix-question-card]"), (card) => answerControl(card) || card.querySelector("button:not([disabled])"));
    const target = controls.find(Boolean) || document.getElementById("section_heading");
    // in place: a card brings itself to the top on focus, which hides the section's name
    focusInPlace(target);
    scrollToTop();
    revealInPage(target);
  }

  // The draft is saved after the move: the save reads the section index as it starts, and a draft
  // saved before it would reopen on the section the surveyor has left (#155).
  function handlePrevSection() {
    goToPreviousSection();
    scheduleDraftSaveAndSync();
  }

  function handleNextSection() {
    const ok = goToNextSection();
    scheduleDraftSaveAndSync();
    if (!ok) {
      scrollToFirstPendingQuestion();
    }
  }

  async function submitForm() {
    if (!validateCurrentSection()) {
      scrollToFirstPendingQuestion();
      return;
    }
    if (draftSyncTimer) clearTimeout(draftSyncTimer);
    isSubmitting.value = true;
    submissionError.value = "";

    const draftKey = currentDraftId.value || generateSurveyId();

    try {
      const recordedBlob = await stopRecording();
      if (recordedBlob && recordedBlob.size > 0) {
        await saveAudioForResponse(draftKey, recordedBlob);
      }
    } catch (audioErr) {
      console.warn("Failed saving audio recording:", audioErr);
    }

    // A submit the device could not store stays on screen with its answers and a Try again, instead
    // of a success screen for an interview that was never queued, or a spinner that never stops (#32)
    try {
      await saveOfflineRecord();
      isSubmitted.value = true;
      // back to the survey's first entry, so Back from the success screen leaves it
      if (sectionStep > 0) router.go(-sectionStep);
      sectionStep = 0;
    } catch (err) {
      console.error("Failed to submit survey:", err);
      submissionError.value = __("The interview could not be saved on this device. Storage may be full. Please try again.");
    } finally {
      isSubmitting.value = false;
    }
  }

  function resetSurvey() {
    if (draftSyncTimer) clearTimeout(draftSyncTimer);
    discardAudio();
    responses.value = {};
    activeSectionIndex.value = 0;
    isSubmitted.value = false;
    submissionError.value = "";
    isSubmissionSynced.value = false;
    submittedResponseId.value = "";
    hasCopiedCode.value = false;
    currentDraftId.value = generateSurveyId();
    const survey = openSurveyName();
    if (survey && versionInUse(survey) !== survey) return selectSurvey(survey, { startNew: true });
  }

  // The microphone records for the draft being filled, and only while one is: not on the project
  // page or the success screen (#37)
  // OmniQuery Settings can turn recording off for the site and the survey's workspace for its own
  // surveys. The shorter of their two limits counts, and 0 is no limit
  const recordingAllowed = computed(() => Boolean(appSetting("allow_recording", 1) && (activeTemplate.value?.recording?.allowed ?? 1)));
  const recordingMinutes = () => {
    const limits = [appSetting("recording_minutes", 0), activeTemplate.value?.recording?.minutes].filter((minutes) => minutes > 0);
    return limits.length ? Math.min(...limits) : 0;
  };
  const canRecord = computed(() => recordingAllowed.value && Boolean(activeTemplate.value) && !hasNoQuestions.value && !isSubmitted.value);
  const recordingDraftId = computed(() => (canRecord.value ? currentDraftId.value || "" : ""));

  // Leaving the draft by any route (Home, Back, another survey, a resumed draft, submitting) releases
  // the microphone, and what was recorded stays with the draft it was recorded for. Submitting has
  // already saved its recording by then, so stopRecording() finds nothing to keep.
  async function keepRecordingFor(draftId) {
    const blob = await stopRecording();
    if (blob && draftId) await saveAudioForResponse(draftId, blob);
  }
  watch(recordingDraftId, (_, leftDraftId) => keepRecordingFor(leftDraftId));
  onRecordingLimit(() => keepRecordingFor(recordingDraftId.value), recordingMinutes);

  // What the microphone alert says for each failure; null when there is nothing to say
  const MICROPHONE_ALERTS = {
    limit: () => ({ theme: "amber", title: __("Recording stopped at {0} minutes", [recordingMinutes()]), description: __("What was recorded is saved. Tap the microphone to record the rest.") }),
    denied: () => ({ title: __("Microphone access is blocked"), description: __("Allow microphone access for this site in your browser settings, then tap the microphone again.") }),
    unsupported: () => ({ title: __("Recording is not available"), description: __("This browser cannot record audio. The survey still saves without a recording.") }),
    "no-device": () => ({ title: __("No microphone found"), description: __("Connect a microphone, then tap the microphone again.") }),
    error: () => ({ title: __("Could not start the microphone"), description: __("Another app may be using it. Close that app, then tap the microphone again.") }),
  };
  const microphoneAlert = computed(() => {
    const wording = canRecord.value && MICROPHONE_ALERTS[audioState.value];
    return wording ? wording() : null;
  });

  // Why the location was not recorded; the interview still saves without one (#27)
  const GPS_ALERTS = {
    denied: () => ({ title: __("Location access is blocked"), description: __("Allow location access for this site in your browser settings, then tap Retry GPS.") }),
    unavailable: () => ({ title: __("Location unavailable"), description: __("Turn on location on this device, then tap Retry GPS.") }),
    timeout: () => ({ title: __("Location timed out"), description: __("Move to an open spot or near a window, then tap Retry GPS.") }),
    unsupported: () => ({ title: __("Location is not supported"), description: __("This browser cannot share a location. The interview still saves without one.") }),
  };
  const gpsAlert = computed(() => {
    return GPS_ALERTS[gpsStatus.value]?.() || null;
  });

  // The question that asked for the location gets the answer, the alert and the busy button (#132).
  // A failed retry leaves an earlier answer as it was.
  const gpsQuestionCode = ref("");
  function captureLocation(code) {
    gpsQuestionCode.value = code;
    captureGPS((fix) => setResponse(code, fix));
  }
  const locationProps = (code) =>
    code && code === gpsQuestionCode.value
      ? { gpsAlert: gpsAlert.value, gpsLocating: gpsStatus.value === "locating" }
      : { gpsAlert: null, gpsLocating: false };

  // One interview's location never goes out with the next. A draft gets its id on its first save, so
  // only a change from one id to another, or to another survey, is a new interview.
  watch(
    () => [activeTemplate.value?.name || activeTemplate.value?.template_name || "", currentDraftId.value || ""],
    ([name, id], [oldName, oldId]) => {
      if (name === oldName && (!oldId || id === oldId)) return;
      const resumed = resumedDraft.value;
      restoreGPS(id && resumed?.response_uid === id ? resumed.gps : null);
      gpsQuestionCode.value = "";
    }
  );

  // Queued interviews wait while the session is gone; a guest's queue is not theirs to sign in for (#33)
  const sessionAlert = computed(() => {
    if (isGuest.value || !(needsLogin.value || catalogFailure.value === "signin")) return null;
    const count = pendingWALCount.value;
    const uploads = () => (count === 1 ? __("Sign in again to upload 1 interview") : __("Sign in again to upload {0} interviews", [count]));
    return { title: __("Session expired"), description: count ? uploads() : __("Sign in again to get your surveys") };
  });

  // Why the list of surveys is empty or old, when it is not the connection (PR #109)
  const CATALOG_ALERTS = {
    refused: () => ({ theme: "red", title: __("You do not have access to OmniQuery surveys"), description: __("Ask your supervisor. Interviews saved on this device are kept.") }),
    server: () => ({ theme: "amber", title: __("The server could not send your surveys"), description: __("You can still use the surveys saved on this device.") }),
  };
  const catalogAlert = computed(() => (!activeTemplate.value && CATALOG_ALERTS[catalogFailure.value]?.()) || null);
  const isRefreshingCatalog = ref(false);
  async function refreshCatalog() {
    isRefreshingCatalog.value = true;
    await loadAvailableTemplates();
    isRefreshingCatalog.value = false;
  }

  async function triggerSync() {
    await forceSyncAll();
    await loadActiveDrafts();
  }

  // vue-router calls this for Back, Forward and go(), and not for a page the app itself opens
  const onHistoryMove = async (to) => {
    const place = window.history.state;
    if (place?.draftId && place.draftId === currentDraftId.value && activeTemplate.value) {
      if (!isSubmitted.value) return showSectionEntry(place);
      if (!place.step) return; // submitForm went back to the first entry
    }
    if (await showRoute(router.resolve(to), place)) showSurveyStart();
  };

  onMounted(init);
  onBeforeUnmount(router.options.history.listen(onHistoryMove));

  const headerTitle = computed(() => {
    return activeTemplate.value
      ? activeTemplate.value.title
      : activeProjectId.value
      ? activeProjectTitle.value || __("Project Details")
      : "";
  });

  // The tab and the browser's history menu name the page shown. Until the first page is loaded the
  // title is the one the server rendered.
  watchEffect(() => {
    if (!isLoading.value) document.title = [headerTitle.value, "OmniQuery"].filter(Boolean).join(" · ");
  });

  const omniqueryContext = {
    isOnline,
    pendingWALCount,
    textSize,
    progressPercent,
    isRecording,
    isAudioPaused,
    canRecord,
    hasNoQuestions,
    triggerSync,
  };

  return {
    autoAdvance,
    isFocusMode,
    focusQuestionIndex,
    showExitDialog,
    liveAnnouncementText,
    textSize,
    cycleTextSize,
    setTextSize,
    isOnline,
    pendingWALCount,
    quarantinedWALCount,
    unsentFileCount,
    captureLocation,
    locationProps,
    isRecording,
    isAudioPaused,
    toggleAudio,
    microphoneAlert,
    dismissMicrophoneAlert: discardAudio,
    sessionAlert,
    catalogAlert,
    isRefreshingCatalog,
    refreshCatalog,
    draftRefusalAlert,
    signIn,
    submissionError,
    activeTemplate,
    activeSectionIndex,
    availableTemplates,
    isUnassigned,
    showCatalog,
    sections,
    activeSection,
    hasNoQuestions,
    activeSectionTitle,
    activeQuestions,
    sectionGrids,
    questionsByCode,
    responses,
    validationErrors,
    isSubmitting,
    isSubmitted,
    currentDraftId,
    activeDrafts,
    allDrafts,
    loadActiveDrafts,
    cachedTemplatesMap,
    isLoading,
    loadingSurveyId,
    downloadingSurveyId,
    showWALDrawer,
    searchQuery,
    selectedProject,
    activeProjectId,
    isGuest,
    activeProjectTitle,
    headerTitle,
    showFilledFormsModal,
    filledFormsInitialFilter,
    submittedResponseId,
    submittedTimestamp,
    hasCopiedCode,
    isSubmissionSynced,
    isSyncingSubmission,
    submissionRefusal,
    isServerFault,
    progressPercent,
    displayQuestionItems,
    isFullForm,
    toggleFullForm,
    isQuestionVisible,
    isSectionComplete,
    handleDownloadSurvey,
    handleDownloadProjectSurveys,
    openProjectPage,
    closeProjectPage,
    openFilteredFilledForms,
    openRecoveryFromWALDrawer,
    handleResumeDraftFromModal,
    handleSyncSubmittedNow,
    copyResponseCode,
    toggleFocusMode,
    openFocusMode,
    onQuestionAnswered,
    goToNextQuestion,
    setResponse,
    onFocusModeFinishSection,
    onExit,
    onHome,
    confirmExit,
    goHome,
    selectSurvey,
    handlePrevSection,
    handleNextSection,
    submitForm,
    resetSurvey,
    triggerSync,
    omniqueryContext,
    __,
  };
}
