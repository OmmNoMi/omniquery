import { ref, computed } from "vue";

const CORE_HINDI = {
  "Surveys": "सर्वेक्षण सूची",
  "Start Survey": "सर्वेक्षण शुरू करें",
  "Start Survey →": "सर्वेक्षण शुरू करें →",
  "Select an active field survey to begin recording responses.": "प्रतिक्रियाएं दर्ज करने के लिए सक्रिय सर्वेक्षण चुनें।",
  "Workspaces": "कार्यक्षेत्र",
  "All Workspaces": "सभी कार्यक्षेत्र",
  "Projects": "परियोजनाएं",
  "All Projects": "सभी परियोजनाएं",
  "Search surveys...": "सर्वेक्षण खोजें...",
  "Loading...": "लोड हो रहा है...",
  "Survey Submitted": "सर्वेक्षण सफलतापूर्वक दर्ज",
  "Response recorded successfully in offline queue.": "प्रतिक्रिया ऑफ़लाइन कतार में सफलतापूर्वक दर्ज कर ली गई है।",
  "New Response": "नया प्रपत्र भरें",
  "All Surveys": "सभी सर्वेक्षण",
  "Section": "अनुभाग",
  "of": "का",
  "Completed": "पूर्ण",
  "Previous": "पिछला",
  "Next": "अगला",
  "Save Offline": "ऑफ़लाइन सहेजें",
  "Submit Survey": "सर्वेक्षण जमा करें",
  "Submitting...": "जमा हो रहा है...",
  "Online": "ऑनलाइन",
  "Offline": "ऑफ़लाइन",
  "Offline Ready": "ऑफ़लाइन तैयार",
  "WAL Queue": "प्रतीक्षारत कतार",
  "Pending": "प्रतीक्षारत",
  "Survey Responses": "सर्वेक्षण प्रतिक्रियाएं",
  "Sync Now": "अभी सिंक करें",
  "Close": "बंद करें",
  "Exit Form": "प्रपत्र से बाहर निकलें",
  "Exit Survey?": "सर्वेक्षण से बाहर निकलें?",
  "Your responses are saved in offline drafts. Return to the survey list?": "आपकी प्रविष्टियां ड्राफ्ट में सुरक्षित हैं। क्या आप सर्वेक्षण सूची में जाना चाहते हैं?",
  "Stay": "यहीं रहें",
  "Exit": "बाहर निकलें",
  "Grid": "ग्रिड",
  "Dropdown": "ड्रॉपडाउन",
  "Choice Layout": "विकल्प लेआउट",
  "Direct Grid": "प्रत्यक्ष ग्रिड",
  "Search Dropdown": "खोज ड्रॉपडाउन",
  "This field is required": "यह फ़ील्ड अनिवार्य है",
  "Saved offline": "ऑफ़लाइन सुरक्षित किया गया",
  "No active surveys available.": "कोई सक्रिय सर्वेक्षण उपलब्ध नहीं है।",
  "Check your network connection or permissions.": "अपना नेटवर्क कनेक्शन या अनुमतियां जांचें।",
  "Text Size": "अक्षर आकार",
  "Sections": "अनुभाग",
  "Questions": "प्रश्न",
};

const initialLang = (typeof window !== "undefined" && localStorage.getItem("omniquery_lang")) || "en";
const currentLang = ref(initialLang);

// Dynamic supported languages list scoped by active survey/project
const supportedLanguages = ref([
  { code: "en", label: "English", is_default: true },
  { code: "hi", label: "हिन्दी (Hindi)", is_default: false },
]);

// Runtime in-memory translation dictionary cache { [langCode]: { [text]: translatedText } }
const translationCache = ref({});

export function useTranslation() {
  function __(text) {
    if (!text) return "";
    const lang = currentLang.value;
    if (lang === "en") return text;

    // 1. Dynamic cache from server / template dictionary
    if (translationCache.value[lang] && translationCache.value[lang][text]) {
      return translationCache.value[lang][text];
    }

    // 2. Window global messages (Frappe desk / portal inject)
    const globalDict = (typeof window !== "undefined" && window.__messages) || {};
    if (globalDict[text]) return globalDict[text];

    // 3. Fallback to bundled Hindi dictionary if lang is 'hi'
    if (lang === "hi" && CORE_HINDI[text]) return CORE_HINDI[text];

    return text;
  }

  function setLanguage(lang) {
    if (!lang) return;
    currentLang.value = lang;
    if (typeof window !== "undefined") {
      localStorage.setItem("omniquery_lang", lang);
      document.documentElement.lang = lang;
    }
  }

  function toggleLanguage() {
    const list = supportedLanguages.value;
    if (!list || list.length <= 1) return;
    const currentIdx = list.findIndex((l) => l.code === currentLang.value);
    const nextIdx = (currentIdx + 1) % list.length;
    setLanguage(list[nextIdx].code);
  }

  function setSupportedLanguages(langs, defaultLang = null) {
    if (Array.isArray(langs) && langs.length > 0) {
      supportedLanguages.value = langs.map((l) => {
        if (typeof l === "string") {
          return { code: l, label: l.toUpperCase(), is_default: false };
        }
        return {
          code: l.code || l.language,
          label: l.label || l.language_name || l.code || l.language,
          is_default: Boolean(l.is_default),
        };
      });

      // If currentLang is not in the new supported list, reset to default or first
      const hasCurrent = supportedLanguages.value.some((l) => l.code === currentLang.value);
      if (!hasCurrent) {
        const target = defaultLang || supportedLanguages.value.find((l) => l.is_default)?.code || supportedLanguages.value[0].code;
        setLanguage(target);
      }
    }
  }

  function setLanguageTranslations(langCode, dict) {
    if (!langCode || !dict) return;
    if (!translationCache.value[langCode]) {
      translationCache.value[langCode] = {};
    }
    Object.assign(translationCache.value[langCode], dict);
  }

  function getQuestionLabel(question) {
    if (!question) return "";
    const lang = currentLang.value;
    if (lang === "en") {
      return question.label || question.label_en || question.question_code || "";
    }
    // 1. Dynamic field-level translations map
    if (question.label_translations && question.label_translations[lang]) {
      return question.label_translations[lang];
    }
    // 2. Legacy Hindi field backwards compatibility
    if (lang === "hi") {
      if (question.label_hi) return question.label_hi;
      if (question.label_translated) return question.label_translated;
    }
    const base = question.label || question.label_en || question.question_code || "";
    return __(base);
  }

  function getSectionTitle(section) {
    if (!section) return "";
    const lang = currentLang.value;
    if (lang === "en") {
      return section.section_title || section.title || "";
    }
    // 1. Dynamic field-level section translations map
    if (section.section_title_translations && section.section_title_translations[lang]) {
      return section.section_title_translations[lang];
    }
    // 2. Legacy Hindi field backwards compatibility
    if (lang === "hi") {
      if (section.section_title_hi) return section.section_title_hi;
      if (section.section_title_translated) return section.section_title_translated;
    }
    return __(section.section_title || section.title || "");
  }

  function getSectionDescription(section) {
    if (!section) return "";
    const lang = currentLang.value;
    if (lang === "en") {
      return section.description || "";
    }
    if (section.description_translations && section.description_translations[lang]) {
      return section.description_translations[lang];
    }
    if (lang === "hi" && section.description_translated) {
      return section.description_translated;
    }
    return section.description ? __(section.description) : "";
  }

  function getOptionLabel(option, question = null) {
    if (option === null || option === undefined) return "";
    const lang = currentLang.value;
    const rawVal = typeof option === "object" ? (option.label || option.value) : String(option);

    if (lang === "en") return rawVal;

    // Check if question has options_translations array for currentLang matching index
    if (question && question.options && question.options_translations && question.options_translations[lang]) {
      const idx = question.options.findIndex((o) => {
        const val = typeof o === "object" ? (o.value || o.label) : String(o);
        return val === (typeof option === "object" ? (option.value || option.label) : String(option));
      });
      if (idx !== -1 && question.options_translations[lang][idx]) {
        return question.options_translations[lang][idx];
      }
    }

    if (typeof option === "object" && option.label) {
      return __(option.label);
    }
    return __(rawVal);
  }

  return {
    __,
    currentLang,
    supportedLanguages,
    toggleLanguage,
    setLanguage,
    setSupportedLanguages,
    setLanguageTranslations,
    getQuestionLabel,
    getSectionTitle,
    getSectionDescription,
    getOptionLabel,
  };
}
