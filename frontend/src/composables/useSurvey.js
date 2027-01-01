import { ref, computed, watch } from "vue";
import { db, audioRecordingsFor, mine, NOT_SYNCED } from "../services/db";
import { claimAnswerFiles, deleteAnswerFiles } from "../services/answerFiles";
import { isAnswered } from "../utils/responsePayload";
import { PHONE_ERROR, isPhoneQuestion, isValidMobile } from "../utils/phone";
import { comparisonError } from "../utils/answerComparison";
import { dateError, startingDate, surveyorAnswers } from "../utils/dateRules";
import { numberError } from "../utils/numberRules";
import { gridsByCode, inDisplayOrder } from "../utils/questionLayout";
import { useTranslation } from "./useTranslation";
import { readCall, readFailure } from "./useWAL";
import { REQUIRED_ERROR } from "../utils/requiredMessage";
import { uuidv4 } from "../utils/uuid";
import { byQuestionCode } from "../utils/cascadingOptions";
import { projectHelp } from "../utils/projectHelp";
import { templatesOfProject } from "../utils/projectTemplates";

// a new interview is filed under a UUIDv4 the server also checks (#25)
export const generateSurveyId = uuidv4;

export function useSurvey() {
  const { __, getRuleMessage } = useTranslation();
  const activeTemplate = ref(null);
  const activeSectionIndex = ref(0);
  const availableTemplates = ref([]);
  // the server says the user is in no project and holds no site-wide role (#57); unknown offline
  const isUnassigned = ref(false);
  // why the last read of the survey list, and of one survey, failed (readFailure); "" when it did not
  const catalogFailure = ref("");
  const surveyFailure = ref("");
  // the draft showSurvey resumed, with the location saved in it (#133)
  const resumedDraft = ref(null);
  const responses = ref({});
  const validationErrors = ref({});
  const isSubmitting = ref(false);
  const isSubmitted = ref(false);
  const currentDraftId = ref(null);
  const activeDrafts = ref({});

  const allDrafts = ref([]);
  const cachedTemplatesMap = ref({});

  async function refreshCachedTemplatesMap() {
    try {
      const records = await db.templates.toArray();
      const map = {};
      for (const r of records) {
        if (r.template_name && r.schema) {
          const qCount = (r.schema.questions || []).length;
          map[r.template_name] = {
            version: r.version || r.schema.version || 1,
            questionCount: qCount,
            modified: r.modified || null,
          };
        }
      }
      cachedTemplatesMap.value = map;
      return map;
    } catch (e) {
      cachedTemplatesMap.value = {};
      return {};
    }
  }

  async function downloadSurveyForOffline(surveyId) {
    if (!surveyId) return false;
    try {
      const payload = await fetchRemoteSchema(surveyId);
      if (payload) {
        const schema = payload.schema || payload;
        schema.template_name = schema.template_name || payload.template_name || surveyId;
        schema.title = schema.title || payload.title || surveyId;
        schema.response_title_format = schema.response_title_format || payload.response_title_format || "{respondent_name} - {village_gp} ({enterprise_name})";
        await cacheTemplateLocally(surveyId, schema, payload);
        await refreshCachedTemplatesMap();
        return true;
      }
    } catch (e) {
      console.warn("Failed to download survey for offline:", e);
    }
    return false;
  }

  async function downloadProjectSurveysForOffline(projectId) {
    const list = templatesOfProject(availableTemplates.value, projectId);
    let downloaded = 0;
    for (const t of list) {
      const ok = await downloadSurveyForOffline(t.name);
      if (ok) downloaded++;
    }
    await refreshCachedTemplatesMap();
    return { downloaded, total: list.length };
  }

  async function loadActiveDrafts() {
    try {
      const drafts = await db.responses.where("status").equals("Draft").filter(mine).toArray();
      // Sort drafts descending by most recently updated
      drafts.sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));
      allDrafts.value = drafts;
      const draftMap = {};
      for (const d of drafts) {
        if (d.template_name && !draftMap[d.template_name]) {
          draftMap[d.template_name] = d;
        }
      }
      activeDrafts.value = draftMap;
      return draftMap;
    } catch (e) {
      activeDrafts.value = {};
      allDrafts.value = [];
      return {};
    }
  }

  async function loadAvailableTemplates() {
    // 1. Immediately read cached templates from IndexedDB (instant offline render)
    try {
      const cachedList = await db.templates.toArray();
      if (cachedList && cachedList.length > 0) {
        // a version since replaced stays on the device for its drafts, but is not offered
        const replaced = new Set(cachedList.flatMap((t) => t.replaces || []));
        availableTemplates.value = cachedList.filter((t) => !replaced.has(t.template_name)).map((t) => ({
          name: t.template_name,
          title: t.title,
          project: t.project,
          project_name: t.project_name || t.project,
          grantor_organization: t.grantor_organization || "",
          project_description: t.description || "",
          project_status: t.project_status || "",
          version: t.version || 1,
          replaces: t.replaces || [],
          target_category: t.target_category || "Survey",
          workspace: t.workspace,
          workspace_title: t.workspace_title,
          response_title_format: t.response_title_format,
          ...projectHelp(t),
        }));
      }
    } catch (e) {
      console.warn("Could not read cached templates from IndexedDB:", e);
    }

    // 2. Fetch fresh bootstrap data from server if online
    try {
      const data = await readCall("omniquery.api.survey.get_bootstrap_data");
      catalogFailure.value = "";
      const payload = (data && data.message) || data || {};
      const templates = payload.templates || [];
      isUnassigned.value = Boolean(payload.is_unassigned);
      // an unassigned user's empty list is the server's answer, not a reason to try another endpoint
      if (templates.length > 0 || isUnassigned.value) {
        const formatted = [];
        for (const t of templates) {
          const schema = t.schema || {};
          schema.template_name = t.name;
          schema.title = t.title;
          schema.project = t.project;
          schema.project_name = t.project_name;
          schema.version = t.version;
          schema.target_category = t.target_category;
          schema.workspace = t.workspace;
          schema.workspace_title = t.workspace_title;
          schema.grantor_organization = t.grantor_organization;
          schema.project_description = t.project_description;
          schema.project_status = t.project_status;
          schema.response_title_format = t.response_title_format || schema.response_title_format || "{respondent_name} - {village_gp} ({enterprise_name})";

          // Persist full schema to IndexedDB
          await db.templates.put({
            template_name: t.name,
            title: t.title,
            project: t.project,
            project_name: t.project_name || t.project,
            grantor_organization: t.grantor_organization || "",
            description: t.project_description || "",
            project_status: t.project_status || "",
            version: t.version || 1,
            replaces: t.replaces || [],
            target_category: t.target_category || "Survey",
            workspace: t.workspace,
            workspace_title: t.workspace_title,
            response_title_format: schema.response_title_format,
            // the project's helpline and SOPs, so the project page has them offline (#14)
            ...projectHelp(t),
            schema: schema,
            modified: new Date().toISOString(),
          });

          formatted.push({
            name: t.name,
            title: t.title,
            project: t.project,
            project_name: t.project_name || t.project,
            grantor_organization: t.grantor_organization || "",
            project_description: t.project_description || "",
            project_status: t.project_status || "",
            version: t.version || 1,
            replaces: t.replaces || [],
            target_category: t.target_category || "Survey",
            workspace: t.workspace,
            workspace_title: t.workspace_title,
            response_title_format: schema.response_title_format,
            ...projectHelp(t),
          });
        }
        availableTemplates.value = formatted;
        await loadActiveDrafts();
        return availableTemplates.value;
      }
    } catch (e) {
      console.warn("Could not fetch get_bootstrap_data from server:", e);
    }

    // 3. Fallback to list_active_templates if get_bootstrap_data didn't return templates
    try {
      const data = await readCall("omniquery.api.survey.list_active_templates");
      catalogFailure.value = "";
      const list = Array.isArray(data) ? data : ((data && data.message) || []);
      if (list.length > 0) {
        availableTemplates.value = list;
        // Background prefetch schemas for all templates
        for (const tmpl of list) {
          fetchRemoteSchema(tmpl.name).then((payload) => {
            if (payload) {
              const schema = payload.schema || payload;
              cacheTemplateLocally(tmpl.name, schema, payload);
            }
          }).catch((e) => console.warn(`Could not prefetch the survey ${tmpl.name}:`, e));
        }
      }
    } catch (e) {
      console.warn("Could not fetch active templates list:", e);
      catalogFailure.value = await readFailure(e);
      // the server would take no interview, so none is offered; the copies stay for the drafts that need them
      if (catalogFailure.value === "refused") availableTemplates.value = [];
    }

    await loadActiveDrafts();
    await refreshCachedTemplatesMap();
    return availableTemplates.value;
  }

  async function getCachedTemplate(surveyId) {
    try {
      const cached = await db.templates.get(surveyId);
      if (cached && cached.schema) {
        return cached.schema;
      }
      const byTitle = await db.templates.where("title").equals(surveyId).first();
      return (byTitle && byTitle.schema) || null;
    } catch (e) {
      return null;
    }
  }

  async function cacheTemplateLocally(surveyId, schema, payload) {
    try {
      // get_schema sends no project help, so keep what the bootstrap cached unless the payload has its own
      const cached = await db.templates.get(surveyId);
      await db.templates.put({
        ...projectHelp({ ...cached, ...payload }),
        template_name: surveyId,
        title: schema.title,
        project: schema.project || (payload && payload.project),
        project_name: schema.project_name || (payload && payload.project_name) || schema.project,
        grantor_organization: schema.grantor_organization || (payload && payload.grantor_organization) || "",
        description: schema.description || (payload && payload.description) || "",
        // get_schema sends no project status either; the header shows the cached one offline (#16)
        project_status: schema.project_status || (payload && payload.project_status) || (cached && cached.project_status) || "",
        version: schema.version || (payload && payload.version) || 1,
        // get_schema does not send it, only the lists do
        replaces: (cached && cached.replaces) || [],
        target_category: schema.target_category || (payload && payload.target_category) || "Survey",
        workspace: schema.workspace || (payload && payload.workspace) || "",
        workspace_title: schema.workspace_title || (payload && payload.workspace_title) || "",
        response_title_format: schema.response_title_format || "{respondent_name} - {village_gp} ({enterprise_name})",
        schema: JSON.parse(JSON.stringify(schema)),
        modified: new Date().toISOString(),
      });
    } catch (e) {
      console.warn(`Could not cache the survey ${surveyId} on this device:`, e);
    }
  }

  async function fetchRemoteSchema(surveyId) {
    try {
      const data = await readCall("omniquery.api.survey.get_schema", { template_name: surveyId });
      surveyFailure.value = "";
      return data || null;
    } catch (e) {
      surveyFailure.value = await readFailure(e);
      return null;
    }
  }

  // Each load takes the next number, so one that waited on the server can tell it is no longer wanted
  let latestLoad = 0;
  function cancelLoad() {
    latestLoad++;
  }

  // The draft to resume: the one asked for, or this survey's most recent. None without answers.
  async function draftToResume(surveyId, draftId, leftDraftId) {
    let draft = null;
    try {
      if (draftId) {
        draft = await db.responses.get(draftId);
      } else {
        const matchingDrafts = await db.responses
          .where("template_name")
          .equals(surveyId)
          .and((d) => mine(d) && d.status === "Draft")
          .toArray();
        matchingDrafts.sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));
        // Back returns to the draft it left, if that is still one, before a newer draft
        draft = matchingDrafts.find((d) => d.response_uid === leftDraftId) || matchingDrafts[0];
      }
    } catch (e) {
      console.warn("Could not read the saved draft:", e);
    }
    return draft && mine(draft) && Object.keys(draft.responses || {}).length > 0 ? draft : null;
  }

  // The survey and its answers go on the page together, so nothing typed there is replaced later
  function showSurvey(schema, draft) {
    resumedDraft.value = draft;
    activeTemplate.value = inDisplayOrder(schema);
    currentDraftId.value = draft ? draft.response_uid : generateSurveyId();
    responses.value = draft ? { ...draft.responses } : {};
    activeSectionIndex.value = draft ? draftSectionIndex(draft) : 0;
  }

  // The server's copy of the survey already open: new questions, the surveyor's answers and place kept
  function refreshSurvey(schema) {
    const place = { active_section_code: activeSection.value?.section_code, active_section_index: activeSectionIndex.value };
    activeTemplate.value = inDisplayOrder(schema);
    activeSectionIndex.value = draftSectionIndex(place);
  }

  // Gets the server's copy, hands it to `show`, and saves it on the device for offline use
  async function downloadSchema(surveyId, show) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      surveyFailure.value = "network";
      return;
    }
    try {
      const payload = await fetchRemoteSchema(surveyId);
      if (!payload) return;
      const schema = payload.schema || payload;
      schema.template_name = schema.template_name || payload.template_name || surveyId;
      schema.title = schema.title || payload.title || surveyId;
      schema.response_title_format = schema.response_title_format || payload.response_title_format || "{respondent_name} - {village_gp} ({enterprise_name})";
      show(schema);
      await cacheTemplateLocally(surveyId, schema, payload);
    } catch (e) {
      console.warn("Could not refresh remote schema, using local cache:", e);
    }
  }

  // The version in use, for a link to one it replaced; the survey itself when nothing replaced it
  function versionInUse(surveyId) {
    const newer = availableTemplates.value.filter((t) => t.replaces?.includes(surveyId));
    return newer.sort((a, b) => b.version - a.version)[0]?.name || surveyId;
  }

  // A new interview starts on the version in use. Resolves once the survey is open: at once from
  // the copy on this device, which the server's then refreshes, or when the server answers if that
  // copy has no questions or there is none. Null when this device cannot get it, or undefined when
  // the surveyor left or opened another survey meanwhile: a late answer then changes nothing on
  // the page.
  async function loadTemplate(surveyId, options = {}) {
    if (!surveyId) return null;
    const load = ++latestLoad;
    const abandoned = () => load !== latestLoad;
    const isStartNew = options === false || (typeof options === "object" && options.startNew);
    const targetDraftId = typeof options === "object" ? options.draftId : null;

    // a new survey leaves the saved drafts as they are
    let draft = isStartNew ? null : await draftToResume(surveyId, targetDraftId, options?.leftDraftId);
    const inUse = versionInUse(surveyId);
    // answers begun on an earlier version are finished on it
    if (!draft && inUse !== surveyId) {
      surveyId = inUse;
      if (!isStartNew) draft = await draftToResume(surveyId);
    }
    const cached = await getCachedTemplate(surveyId);
    if (abandoned()) return undefined;

    if (cached) showSurvey(cached, draft);
    if (cached?.questions?.length) {
      downloadSchema(surveyId, (schema) => {
        if (!abandoned()) refreshSurvey(schema);
      });
      return activeTemplate.value;
    }

    // no copy, or one without questions: there is nothing to answer until the server's arrives
    let opened = cached ? activeTemplate.value : null;
    await downloadSchema(surveyId, (schema) => {
      if (abandoned()) return;
      showSurvey(schema, draft);
      opened = activeTemplate.value;
    });
    return abandoned() ? undefined : opened;
  }

  // gps is useGPS's gpsReport: where the interview happened, or why that is not known
  async function saveDraftLocally(progress = 0, gps = null) {
    if (!activeTemplate.value || isSubmitted.value) return;
    const tmplName = activeTemplate.value.name || activeTemplate.value.template_name;
    if (!tmplName) return;

    try {
      // An untouched survey is not saved, so opening one and leaving adds no empty draft. A saved
      // draft whose answers were all cleared is still written, or the old answers would come back (#34)
      const hasAnswers = surveyorAnswers(responses.value, activeTemplate.value.questions).length > 0;
      if (!hasAnswers && !(currentDraftId.value && (await db.responses.get(currentDraftId.value)))) return;

      if (!currentDraftId.value) {
        currentDraftId.value = generateSurveyId();
      }

      // the created_at here applies to a new draft only: db.js keeps an existing draft's own
      await db.responses.put({
        response_uid: currentDraftId.value,
        template_name: tmplName,
        template_version: activeTemplate.value.version,
        title: activeTemplate.value.title || tmplName,
        response_title_format: activeTemplate.value.response_title_format || "{respondent_name} - {village_gp} ({enterprise_name})",
        responses: JSON.parse(JSON.stringify(responses.value)),
        gps,
        active_section_index: activeSectionIndex.value,
        active_section_code: activeSection.value?.section_code,
        progress_percent: progress,
        status: "Draft",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        synced: NOT_SYNCED,
      });
      await claimAnswerFiles(currentDraftId.value, responses.value);
      await loadActiveDrafts();
    } catch (e) {
      console.warn("Failed to save draft locally:", e);
    }
  }

  async function discardDraft(surveyId, draftId = null) {
    if (!surveyId && !draftId) return;
    try {
      const draftIds = draftId
        ? [draftId]
        : await db.responses
            .where("template_name")
            .equals(surveyId)
            .and((d) => mine(d) && d.status === "Draft")
            .primaryKeys();
      await db.responses.bulkDelete(draftIds);
      // a draft's recordings and pictures go with it, or they would wait for a response that never comes
      for (const id of draftIds) {
        await audioRecordingsFor(id).delete();
        await deleteAnswerFiles(id);
      }

      const tmplName = activeTemplate.value?.name || activeTemplate.value?.template_name;
      if (tmplName === surveyId || currentDraftId.value === draftId) {
        responses.value = {};
        activeSectionIndex.value = 0;
        currentDraftId.value = generateSurveyId();
      }
      await loadActiveDrafts();
    } catch (e) {
      console.warn("Failed to discard draft:", e);
    }
  }

  const sections = computed(() => {
    return (activeTemplate.value && activeTemplate.value.sections) || [];
  });

  const activeSection = computed(() => {
    return sections.value[activeSectionIndex.value] || null;
  });

  // A draft goes back to its section by code: a template put in Order (#169) can move the section
  // that the saved index pointed at. A draft saved before #169 has only the index.
  function draftSectionIndex(draft) {
    const index = sections.value.findIndex((section) => section.section_code === draft.active_section_code);
    if (index >= 0) return index;
    // the section may be gone from a newer version, so stay within the ones there are
    return Math.min(draft.active_section_index || 0, Math.max(sections.value.length - 1, 0));
  }

  function isQuestionVisible(question) {
    if (!question || !question.conditional_logic) return true;
    const logic = question.conditional_logic;
    const parentCode = logic.depends_on || logic.parent_question;
    if (!parentCode) return true;
    // a question with several answers counts for each of them
    const given = [responses.value[parentCode]].flat().map(String);
    if (logic.operator === "equals" || logic.equals !== undefined) {
      const target = logic.equals !== undefined ? logic.equals : logic.value;
      return given.includes(String(target));
    }
    if (logic.operator === "in" || Array.isArray(logic.in)) {
      const targetList = logic.in || logic.values || [];
      return targetList.some((target) => given.includes(String(target)));
    }
    return true;
  }

  const isFullForm = ref(false);
  if (typeof localStorage !== "undefined") {
    isFullForm.value = localStorage.getItem("omniquery_full_form") === "true";
  }

  function toggleFullForm() {
    isFullForm.value = !isFullForm.value;
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("omniquery_full_form", isFullForm.value ? "true" : "false");
    }
  }

  // a section's questions, in template order
  function sectionQuestions(section) {
    if (!section || !activeTemplate.value) return [];
    return (activeTemplate.value.questions || []).filter((q) => q.section_code === section.section_code);
  }

  // A survey can be published with nothing to ask: no sections, or no question in any of them. A
  // question hidden by an answer still counts, and so does a survey with only some sections empty.
  const hasNoQuestions = computed(() => Boolean(activeTemplate.value) && !sections.value.some((section) => sectionQuestions(section).length));

  // the questions a section shows: the hidden ones only with Full Form on
  function shownQuestions(section) {
    const inSection = sectionQuestions(section);
    return isFullForm.value ? inSection : inSection.filter((q) => isQuestionVisible(q));
  }

  const activeQuestions = computed(() => shownQuestions(activeSection.value));

  // A date question that starts with today gets it when the surveyor reaches its section, so an
  // interview finished on a later day has that day. A date they changed or cleared is left alone.
  watch([activeQuestions, responses], ([questions]) => {
    if (isSubmitted.value) return;
    for (const q of questions) {
      const date = startingDate(q);
      if (date && isQuestionVisible(q) && responses.value[q.question_code] === undefined) responses.value[q.question_code] = date;
    }
  });

  // the active section's grids, shown or hidden, for parentGrid: a question under a hidden grid still
  // says which table it belongs to, and the template's questions are never written to (#140)
  const sectionGrids = computed(() => gridsByCode(sectionQuestions(activeSection.value)));

  // every question of the template by code: a dependent question names its parent, which can sit in
  // another section, so it can say which question to answer first
  const questionsByCode = computed(() => byQuestionCode(activeTemplate.value && activeTemplate.value.questions));

  // Its mandatory questions decide it. A section with none is complete once every question it asks is
  // answered, so it doesn't say "Completed" before anyone has answered a thing.
  function isSectionComplete(section) {
    const asked = sectionQuestions(section).filter(isQuestionVisible);
    const mandatory = asked.filter((q) => q.is_mandatory);
    const needed = mandatory.length ? mandatory : asked;
    return needed.length > 0 && needed.every((q) => isAnswered(responses.value[q.question_code]));
  }

  function evaluateFormula(expr, currentResponses) {
    if (!expr || typeof expr !== "string") return null;
    try {
      // Replaces {question_code} with response numeric value (defaulting to 0)
      const replaced = expr.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, code) => {
        const val = currentResponses[code];
        const num = Number(val);
        return isNaN(num) ? 0 : num;
      });
      // Safe math evaluation with restricted characters (digits, math operators, parens, dots, spaces)
      if (/^[\d\s+\-*/().%]+$/.test(replaced)) {
        // eslint-disable-next-line no-eval
        const res = Function(`"use strict"; return (${replaced});`)();
        return typeof res === "number" && !isNaN(res) ? res : null;
      }
    } catch (e) {
      return null;
    }
    return null;
  }

  // Checks the answer comparisons of the questions given (#159). Next and Submit check the section's
  // own; a rule only compares with the same or an earlier section, so its other answer is in by then
  // (#155). An answer the surveyor can no longer see counts as none, and a rule waits for it.
  function validateCrossFieldRules(questions) {
    const shownAnswers = Object.fromEntries(
      (activeTemplate.value?.questions || []).filter(isQuestionVisible).map((q) => [q.question_code, responses.value[q.question_code]]),
    );
    let isValid = true;
    for (const q of questions) {
      const error = comparisonError(q, shownAnswers, getRuleMessage);
      if (error) {
        validationErrors.value[q.question_code] = error;
        isValid = false;
      }
    }
    return isValid;
  }

  // A question the surveyor still has to answer: required, shown by the answers so far, and with no
  // answer yet. Next and Submit refuse to pass one, and the app sends the surveyor to the first (#155).
  function isRequiredAndMissing(q) {
    return Boolean(q.is_mandatory) && isQuestionVisible(q) && !isAnswered(responses.value[q.question_code]);
  }

  function validateCurrentSection() {
    validationErrors.value = {};
    let isValid = true;
    for (const q of activeQuestions.value) {
      const val = responses.value[q.question_code];
      if (isRequiredAndMissing(q)) {
        validationErrors.value[q.question_code] = REQUIRED_ERROR;
        isValid = false;
      } else if (isQuestionVisible(q) && isAnswered(val) && isPhoneQuestion(q) && !isValidMobile(val)) {
        // an optional phone number may be left out, but not left wrong (#22)
        validationErrors.value[q.question_code] = PHONE_ERROR;
        isValid = false;
      } else if (isQuestionVisible(q) && dateError(q, val, __)) {
        validationErrors.value[q.question_code] = dateError(q, val, __);
        isValid = false;
      } else if (isQuestionVisible(q) && numberError(q, val, __)) {
        validationErrors.value[q.question_code] = numberError(q, val, __);
        isValid = false;
      }
    }

    if (!validateCrossFieldRules(activeQuestions.value)) {
      isValid = false;
    }

    return isValid;
  }

  // Next and Previous pass over a section with nothing to show (every question in it hidden), as the
  // surveyor would only press again there. The last section holds Submit, so Next still stops on it,
  // and Previous stops on the first, there being nowhere before it (#154).
  function nextSection() {
    if (!validateCurrentSection()) return false;
    const last = sections.value.length - 1;
    if (activeSectionIndex.value >= last) return false;
    let next = activeSectionIndex.value + 1;
    while (next < last && !shownQuestions(sections.value[next]).length) next++;
    activeSectionIndex.value = next;
    return true;
  }

  function prevSection() {
    if (activeSectionIndex.value <= 0) return false;
    let prev = activeSectionIndex.value - 1;
    while (prev > 0 && !shownQuestions(sections.value[prev]).length) prev--;
    activeSectionIndex.value = prev;
    return true;
  }

  return {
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
    discardDraft,
    generateSurveyId,
    isQuestionVisible,
    isFullForm,
    toggleFullForm,
    isSectionComplete,
    validateCurrentSection,
    evaluateFormula,
    validateCrossFieldRules,
    isRequiredAndMissing,
    nextSection,
    prevSection,
    cachedTemplatesMap,
    refreshCachedTemplatesMap,
    downloadSurveyForOffline,
    downloadProjectSurveysForOffline,
  };
}
