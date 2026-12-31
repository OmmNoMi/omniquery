import { ref, computed, watch } from "vue";
import { appSetting } from "../utils/appSettings";

// The app and the survey each have a language of their own, and changing one never changes the other.
// The app's is its buttons, menus and messages: __(). The survey's is what the template's author
// wrote, its questions, choices, sections and grids: surveyText() and the get...() functions below.

const APP_KEY = "omniquery_lang";
const SURVEY_KEY = "omniquery_survey_lang";
const isBrowser = typeof window !== "undefined";
const saved = (key) => (isBrowser && localStorage.getItem(key)) || "";
const save = (key, lang) => isBrowser && localStorage.setItem(key, lang);

const ENGLISH = [{ code: "en", label: "English", is_default: true }];
const ENGLISH_AND_HINDI = [
  { code: "en", label: "English", is_default: false },
  { code: "hi", label: "हिन्दी", is_default: true },
];

// The languages the app itself is translated into, one for each file in omniquery/locale. The page
// names them (www/omniquery.py), so a new .po file is a new choice here with no code
const appLanguages = (isBrowser && window.frappe?.app_languages) || ENGLISH_AND_HINDI;
const savedAppLang = saved(APP_KEY);
// the one chosen on this device, else the site's (OmniQuery Settings)
const currentLang = ref([savedAppLang, appSetting("app_language")].find((lang) => appLanguages.some(({ code }) => code === lang)) || "hi");

// The survey language the surveyor chose. A device from before there were two starts with the one it
// had, saved at once so that the two are apart from then on
const chosenSurveyLang = ref(saved(SURVEY_KEY) || savedAppLang || "hi");
save(SURVEY_KEY, chosenSurveyLang.value);
// the open survey's languages, its template's, else its project's: the compiled schema's
// supported_languages and default_language. null while no survey is open
const openSurvey = ref(null);
const supportedLanguages = computed(() => openSurvey.value?.languages || []);
// what the open survey is shown in: the surveyor's choice, or the survey's default when it is not
// offered in that. The choice is kept for the next survey
const surveyLang = computed(() => {
  const survey = openSurvey.value;
  if (!survey || survey.languages.some(({ code }) => code === chosenSurveyLang.value)) return chosenSurveyLang.value;
  return survey.fallback;
});

// for the element a survey's wording is in, so that a screen reader reads it in its own voice (WCAG
// 3.1.2), and a right-to-left language runs its own way
const surveyTextAttrs = computed(() => (surveyLang.value === currentLang.value ? {} : { lang: surveyLang.value, dir: "auto" }));

// for toLocaleDateString and toLocaleTimeString: a date is written in the app's language, not the
// phone's, and the way it is written in India (28/12/2026)
const dateLocale = computed(() => `${currentLang.value}-IN`);

// the language of window.__messages: the account's Frappe language, which the server also puts on
// <html lang>. Read before the watch below changes it
const siteLang = typeof document !== "undefined" ? document.documentElement.lang : "";
// <html lang> names the app's language, so screen readers pick the right voice (#45). The server
// renders it from the Frappe language for the loading screen. The app is translated into left-to-right
// languages only; an Urdu .po file would need dir="rtl" (ROADMAP).
if (typeof document !== "undefined") {
  watch(
    currentLang,
    (lang) => {
      document.documentElement.lang = lang;
      document.documentElement.dir = "ltr";
    },
    { immediate: true, flush: "sync" }
  );
}

function fillPlaceholders(text, args) {
  if (!args) return text;
  return text.replace(/\{(\d+)\}/g, (match, i) => (args[i] === undefined ? match : String(args[i])));
}

// A text in a language, from what the page brought (www/omniquery.py), so it works offline:
// window.__messages in the account's language and window.frappe.messages in the others. The text
// itself where there is no translation
function translate(text, lang) {
  if (lang === "en" || !isBrowser) return text;
  const account = !siteLang || siteLang === lang ? window.__messages : null;
  return account?.[text] || window.frappe?.messages?.[lang]?.[text] || text;
}

export function useTranslation() {
  // same signature as Frappe's __(text, replace): "{0}" placeholders are filled from args
  function __(text, args) {
    if (!text) return "";
    return fillPlaceholders(translate(text, currentLang.value), args);
  }

  function setLanguage(lang) {
    if (!appLanguages.some(({ code }) => code === lang)) return;
    currentLang.value = lang;
    save(APP_KEY, lang);
  }

  function setSurveyLanguage(lang) {
    if (!lang) return;
    chosenSurveyLang.value = lang;
    save(SURVEY_KEY, lang);
  }

  // The languages of the survey that opened, as the schema has them ({ code, label, is_default });
  // null when it closed. A survey that names none is in English
  function setSupportedLanguages(langs, defaultLang = null) {
    if (langs === null) {
      openSurvey.value = null;
      return;
    }
    const languages = (langs?.length ? langs : ENGLISH).map((language) => ({
      code: language.code,
      label: language.label || language.code,
      is_default: Boolean(language.is_default),
    }));
    const fallback = languages.find((language) => language.is_default) || languages[0];
    openSurvey.value = { languages, fallback: defaultLang || fallback.code };
  }

  // a template's text in the survey's language. translations is the schema's *_translations map,
  // { [language]: text }: the survey's own wording, so it comes first. It holds the text itself where
  // there is no translation; then a Translation of the site or of hi.po is used. compiled is its
  // *_translated field, frappe._(text) run once when the template was submitted, so in the submitter's
  // language, not the surveyor's: it is the fallback only in Hindi, and only when it differs from the
  // text (#140, #165)
  function localise(text, compiled, translations) {
    const source = text === null || text === undefined ? "" : String(text);
    const lang = surveyLang.value;
    const own = translations && translations[lang];
    if (typeof own === "string" && own && own !== source) return own;
    const live = translate(source, lang);
    if (live !== source) return live;
    if (lang === "hi" && typeof compiled === "string" && compiled && compiled !== source) return compiled;
    return source;
  }

  // survey wording with no translations of its own in the schema: a group's title, a grid's rows and
  // columns, a unit. Same signature as __
  function surveyText(text, args) {
    return fillPlaceholders(localise(text), args);
  }

  function getQuestionLabel(question) {
    if (!question) return "";
    if (surveyLang.value === "hi" && question.label_hi) return question.label_hi;
    return localise(
      question.label || question.label_en || question.question_code || "",
      question.label_translated,
      question.label_translations
    );
  }

  // a question's or a section's description
  function getDescription(item) {
    return localise(item?.description, item?.description_translated, item?.description_translations);
  }

  // an answer comparison's message (#159), picked as a question's label is
  function getRuleMessage(rule) {
    const text = (key) => (typeof rule?.[key] === "string" ? rule[key] : "");
    if (surveyLang.value === "hi" && text("message_hi")) return text("message_hi");
    return localise(text("message"), text("message_translated"));
  }

  // what a slider's number counts, such as litres
  function getUnit(unit, translations) {
    return localise(unit, undefined, translations);
  }

  function getSectionTitle(section) {
    if (!section) return "";
    if (surveyLang.value === "hi" && section.section_title_hi) return section.section_title_hi;
    return localise(section.section_title, section.section_title_translated, section.section_title_translations);
  }

  // a choice from choiceOptions in src/utils/cascadingOptions.js: its authored label, compiled
  // translation and per-language translations
  function getOptionLabel(choice) {
    return localise(choice?.label, choice?.compiled, choice?.translations);
  }

  return {
    __,
    currentLang,
    dateLocale,
    appLanguages,
    setLanguage,
    surveyLang,
    supportedLanguages,
    setSurveyLanguage,
    setSupportedLanguages,
    surveyText,
    surveyTextAttrs,
    getQuestionLabel,
    getDescription,
    getRuleMessage,
    getUnit,
    getSectionTitle,
    getOptionLabel,
  };
}
