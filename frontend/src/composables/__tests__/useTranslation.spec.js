import { describe, it, expect, beforeEach, vi } from "vitest";
import { setLanguages } from "../../../test/support/languages";

// <html lang> must name the language on screen from the moment the app loads, not only after a toggle (#45).
describe("useTranslation sets <html lang>", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    document.documentElement.lang = "en";
    document.documentElement.dir = "rtl";
  });

  async function load() {
    return (await import("../useTranslation")).useTranslation();
  }

  it("to the PWA's default language as soon as it loads", async () => {
    const { currentLang } = await load();
    expect(currentLang.value).toBe("hi");
    expect(document.documentElement.lang).toBe("hi");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("to the surveyor's saved language as soon as it loads", async () => {
    localStorage.setItem("omniquery_lang", "en");
    document.documentElement.lang = "hi";
    await load();
    expect(document.documentElement.lang).toBe("en");
  });

  it("whenever the surveyor switches language", async () => {
    const { setLanguage } = await load();
    setLanguage("en");
    expect(document.documentElement.lang).toBe("en");
    setLanguage("hi");
    expect(document.documentElement.lang).toBe("hi");
  });
});

// #159: an answer comparison's message, picked for the surveyor's language as a question's label is
describe("getRuleMessage", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  const rule = { message: "Expenses cannot exceed income", message_translated: "Expenses (site)", message_hi: "खर्च आय से अधिक नहीं हो सकता" };

  it("prefers the rule's Hindi, then the site's translation, then the message, in Hindi", async () => {
    const { getRuleMessage } = (await import("../useTranslation")).useTranslation();
    expect(getRuleMessage(rule)).toBe("खर्च आय से अधिक नहीं हो सकता");
    expect(getRuleMessage({ ...rule, message_hi: "" })).toBe("Expenses (site)");
    expect(getRuleMessage({ message: "Expenses cannot exceed income" })).toBe("Expenses cannot exceed income");
  });

  it("shows the message as written in English", async () => {
    const { getRuleMessage, setSurveyLanguage } = (await import("../useTranslation")).useTranslation();
    setSurveyLanguage("en");
    expect(getRuleMessage(rule)).toBe("Expenses cannot exceed income");
  });

  it("reads only text, and nothing from a rule with no message", async () => {
    const { getRuleMessage } = (await import("../useTranslation")).useTranslation();
    expect(getRuleMessage({ message: 5, message_hi: ["x"] })).toBe("");
    expect(getRuleMessage(null)).toBe("");
  });
});

// #140: a question's or a section's description, shared by the question card, the matrix card, the
// section card and the grid a question sits under. description_translated is compiled in the
// language of whoever submitted the template, so it is shown only in Hindi.
describe("getDescription", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  async function load(lang) {
    const t = (await import("../useTranslation")).useTranslation();
    setLanguages(t, lang);
    return t;
  }

  it("shows a Hindi surveyor the compiled Hindi", async () => {
    const { getDescription } = await load("hi");
    expect(getDescription({ description: "One row per activity", description_translated: "हर गतिविधि की एक पंक्ति" })).toBe(
      "हर गतिविधि की एक पंक्ति"
    );
  });

  it("puts an English-compiled description through __() for a Hindi surveyor", async () => {
    const { __, getDescription } = await load("hi");
    expect(__("Next")).not.toBe("Next");
    expect(getDescription({ description: "Next", description_translated: "Next" })).toBe(__("Next"));
    expect(getDescription({ description: "Next" })).toBe(__("Next"));
  });

  it("shows an English surveyor the description, never a Hindi-compiled one", async () => {
    const { getDescription } = await load("en");
    expect(getDescription({ description: "Next", description_translated: "अगला" })).toBe("Next");
  });

  it("is nothing with no description", async () => {
    const { getDescription } = await load("hi");
    expect(getDescription({})).toBe("");
    expect(getDescription(null)).toBe("");
  });
});

// #165: a question's label, a section's title and a choice's label. The text goes through __() first,
// which reads the surveyor's own translations. Each *_translated field is frappe._() run once at
// template submit, in the submitter's language, so it is the fallback only in Hindi.
describe("labels, section titles and choices in the surveyor's language", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  async function load(lang) {
    const t = (await import("../useTranslation")).useTranslation();
    setLanguages(t, lang);
    return t;
  }

  it("shows a Hindi surveyor the compiled Hindi", async () => {
    const { getQuestionLabel, getSectionTitle, getOptionLabel } = await load("hi");
    expect(getQuestionLabel({ label_en: "Village", label_translated: "गाँव" })).toBe("गाँव");
    expect(getSectionTitle({ section_title: "Homestead", section_title_translated: "घर-आंगन" })).toBe("घर-आंगन");
    expect(getOptionLabel({ value: "Well", label: "Well", compiled: "कुआँ" })).toBe("कुआँ");
  });

  it("puts English-compiled text through __() for a Hindi surveyor", async () => {
    const { __, getQuestionLabel, getSectionTitle, getOptionLabel } = await load("hi");
    expect(__("Next")).not.toBe("Next");
    expect(getQuestionLabel({ label_en: "Next", label_translated: "Next" })).toBe(__("Next"));
    expect(getQuestionLabel({ label: "Next", label_translated: "Next" })).toBe(__("Next"));
    expect(getSectionTitle({ section_title: "Next", section_title_translated: "Next" })).toBe(__("Next"));
    expect(getOptionLabel({ value: "Next", label: "Next", compiled: "Next" })).toBe(__("Next"));
    expect(getOptionLabel({ value: "Next", label: "Next", compiled: "" })).toBe(__("Next"));
  });

  it("shows an English surveyor the authored text, never Hindi-compiled", async () => {
    const { getQuestionLabel, getSectionTitle, getOptionLabel } = await load("en");
    expect(getQuestionLabel({ label_en: "Village", label_translated: "गाँव" })).toBe("Village");
    expect(getSectionTitle({ section_title: "Household", section_title_translated: "परिवार" })).toBe("Household");
    expect(getOptionLabel({ value: "Yes", label: "Yes", compiled: "हाँ" })).toBe("Yes");
  });

  it("falls back to the app's own Hindi when the survey has none", async () => {
    const { getOptionLabel } = await load("hi");
    expect(getOptionLabel({ value: "Yes", label: "Yes", compiled: "" })).toBe("हाँ");
    expect(getOptionLabel({ value: "Yes", label: "Yes", compiled: "Yes" }), "compiled with no translation").toBe("हाँ");
  });

  it("keeps a template's own Hindi ahead of the compiled text", async () => {
    const { getQuestionLabel, getSectionTitle } = await load("hi");
    expect(getQuestionLabel({ label_en: "Village", label_hi: "ग्राम", label_translated: "गाँव" })).toBe("ग्राम");
    expect(getSectionTitle({ section_title: "Household", section_title_hi: "घर", section_title_translated: "परिवार" })).toBe("घर");
  });

  // a translation fixed on the site after the template was submitted shows at once, not the
  // compiled word from the submit
  it("shows a Hindi surveyor the live translation ahead of the compiled text", async () => {
    document.documentElement.lang = "hi"; // the account's language, as the server renders it
    window.__messages = { Village: "ग्राम (साइट)", Household: "परिवार (साइट)", Yes: "हाँ (साइट)", "Expenses cannot exceed income": "खर्च (साइट)" };
    try {
      const { getQuestionLabel, getSectionTitle, getOptionLabel, getDescription, getRuleMessage } = await load("hi");
      expect(getQuestionLabel({ label_en: "Village", label_translated: "गाँव" })).toBe("ग्राम (साइट)");
      expect(getSectionTitle({ section_title: "Household", section_title_translated: "परिवार" })).toBe("परिवार (साइट)");
      expect(getOptionLabel({ value: "Yes", label: "Yes", compiled: "हाँ" })).toBe("हाँ (साइट)");
      expect(getDescription({ description: "Village", description_translated: "गाँव" })).toBe("ग्राम (साइट)");
      expect(getRuleMessage({ message: "Expenses cannot exceed income", message_translated: "खर्च" })).toBe("खर्च (साइट)");
    } finally {
      delete window.__messages;
    }
  });

  it("is nothing with no text, and reads only text", async () => {
    const { getQuestionLabel, getSectionTitle, getOptionLabel } = await load("hi");
    expect(getQuestionLabel(null)).toBe("");
    expect(getSectionTitle(null)).toBe("");
    expect(getOptionLabel(null)).toBe("");
    expect(getQuestionLabel({ question_code: "q1", label_translated: ["x"] })).toBe("q1");
    expect(getOptionLabel({ value: 0, label: "0", compiled: 0 })).toBe("0");
  });
});

// A survey offered in the languages its template, else its project, names: the compiled schema's
// supported_languages, and a *_translations map for each label, section, description and choice.
describe("a survey's own languages", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  const LANGUAGES = [
    { code: "en", label: "English", is_default: false },
    { code: "hi", label: "हिन्दी", is_default: true },
    { code: "mwr", label: "मारवाड़ी", is_default: false },
  ];

  async function load() {
    return (await import("../useTranslation")).useTranslation();
  }

  const codes = (languages) => languages.map((language) => language.code);

  it("offers no survey language until a survey opens, nor once it closes", async () => {
    const { supportedLanguages, setSupportedLanguages } = await load();
    expect(supportedLanguages.value).toEqual([]);
    setSupportedLanguages(LANGUAGES);
    expect(codes(supportedLanguages.value)).toEqual(["en", "hi", "mwr"]);
    setSupportedLanguages(null);
    expect(supportedLanguages.value).toEqual([]);
  });

  it("offers English and Hindi for a survey that names no languages", async () => {
    const { supportedLanguages, setSupportedLanguages } = await load();
    for (const none of [undefined, []]) {
      setSupportedLanguages(none);
      expect(codes(supportedLanguages.value)).toEqual(["en", "hi"]);
    }
  });

  it("changes the survey's language and never the app's", async () => {
    const { __, currentLang, surveyLang, setSupportedLanguages, setSurveyLanguage } = await load();
    setSupportedLanguages(LANGUAGES);
    setSurveyLanguage("mwr");
    expect(surveyLang.value).toBe("mwr");
    expect(currentLang.value).toBe("hi");
    expect(__("Next")).toBe("अगला");
    expect(document.documentElement.lang, "the page is in the app's language").toBe("hi");
    expect(localStorage.getItem("omniquery_lang")).not.toBe("mwr");
    setSurveyLanguage("en"); // a language the app has too, so it could have followed
    expect(surveyLang.value).toBe("en");
    expect(currentLang.value).toBe("hi");
  });

  it("changes the app's language and never the survey's", async () => {
    const { __, surveyLang, setSupportedLanguages, setLanguage, getQuestionLabel } = await load();
    setSupportedLanguages(LANGUAGES);
    setLanguage("en");
    expect(__("Next")).toBe("Next");
    expect(surveyLang.value).toBe("hi");
    expect(getQuestionLabel({ label_en: "Village", label_translations: { hi: "गाँव" } })).toBe("गाँव");
    expect(localStorage.getItem("omniquery_survey_lang")).toBe("hi");
  });

  it("writes dates in the app's language, whatever the survey's is", async () => {
    const { dateLocale, setLanguage, setSurveyLanguage } = await load();
    const month = () => new Date(2026, 11, 28).toLocaleDateString(dateLocale.value, { month: "short" });
    setSurveyLanguage("en");
    expect(month()).toMatch(/^दिस/);
    setSurveyLanguage("hi");
    setLanguage("en");
    expect(month()).toBe("Dec");
  });

  it("keeps both choices when the app is opened again", async () => {
    const first = await load();
    first.setLanguage("en");
    first.setSurveyLanguage("mwr");
    vi.resetModules();
    const { currentLang, surveyLang } = await load();
    expect(currentLang.value).toBe("en");
    expect(surveyLang.value).toBe("mwr");
  });

  // before the two were apart a survey's language was saved as the app's
  it("starts the survey in the one language an older version saved, and the app in one it has", async () => {
    localStorage.setItem("omniquery_lang", "mwr");
    const { currentLang, surveyLang } = await load();
    expect(surveyLang.value).toBe("mwr");
    expect(currentLang.value).toBe("hi");
  });

  it("ignores a language the app is not translated into", async () => {
    const { currentLang, setLanguage } = await load();
    setLanguage("mwr");
    expect(currentLang.value).toBe("hi");
  });

  it("starts a new device in the site's language, until one is chosen on it", async () => {
    localStorage.clear();
    window.frappe.omniquery_settings = { app_language: "en" };
    try {
      vi.resetModules();
      expect((await load()).currentLang.value).toBe("en");
      vi.resetModules();
      localStorage.setItem("omniquery_lang", "hi");
      expect((await load()).currentLang.value).toBe("hi");
      vi.resetModules();
      localStorage.clear();
      window.frappe.omniquery_settings = { app_language: "xx" };
      expect((await load()).currentLang.value).toBe("hi");
    } finally {
      delete window.frappe.omniquery_settings;
    }
  });

  it("offers the app in every language the page names", async () => {
    window.frappe.app_languages = [{ code: "en", label: "English" }, { code: "ta", label: "தமிழ்" }];
    window.frappe.messages.ta = { Next: "அடுத்து" };
    try {
      const { __, appLanguages, setLanguage } = await load();
      expect(codes(appLanguages)).toEqual(["en", "ta"]);
      setLanguage("ta");
      expect(__("Next")).toBe("அடுத்து");
    } finally {
      delete window.frappe.app_languages;
      delete window.frappe.messages.ta;
    }
  });

  it("shows a survey not offered in the surveyor's choice in its default, and keeps the choice for the next", async () => {
    localStorage.setItem("omniquery_survey_lang", "en");
    const { currentLang, surveyLang, setSupportedLanguages } = await load();
    const app = currentLang.value;
    setSupportedLanguages([{ code: "hi", label: "हिन्दी" }, { code: "mwr", label: "मारवाड़ी", is_default: true }]);
    expect(surveyLang.value).toBe("mwr");
    setSupportedLanguages([{ code: "hi", label: "हिन्दी" }, { code: "bho", label: "भोजपुरी" }], "bho");
    expect(surveyLang.value).toBe("bho");
    setSupportedLanguages(LANGUAGES);
    expect(surveyLang.value).toBe("en");
    expect(currentLang.value, "the app's language never moved").toBe(app);
  });

  // WCAG 3.1.2: a screen reader needs to know which voice reads the question
  it("names the survey's language on its wording only when it is not the app's", async () => {
    const t = await load();
    setLanguages(t, "hi");
    expect(t.surveyTextAttrs.value).toEqual({});
    t.setSurveyLanguage("mwr");
    expect(t.surveyTextAttrs.value).toEqual({ lang: "mwr", dir: "auto" });
  });

  it("shows labels, titles, descriptions and choices from their maps in any language", async () => {
    const { setSurveyLanguage, getQuestionLabel, getSectionTitle, getDescription, getOptionLabel } = await load();
    const { choiceOptions } = await import("../../utils/cascadingOptions");
    const question = {
      question_code: "Q_CRAFT",
      label_en: "Main craft?",
      label_translations: { hi: "मुख्य शिल्प?", mwr: "मुख कारीगरी?" },
      options: ["Pottery", "Weaving"],
      options_translations: { hi: ["मिट्टी के बर्तन", "बुनाई"], mwr: ["माटी रा बासण", "बुणगारी"] },
    };
    const section = {
      section_title: "General Profile",
      description: "Basic artisan info",
      section_title_translations: { mwr: "सामान्य पिछाण" },
      description_translations: { mwr: "कारीगर री मूळ जाणकारी" },
    };
    const choices = () => choiceOptions(question).map(getOptionLabel);

    setSurveyLanguage("en");
    expect(getQuestionLabel(question)).toBe("Main craft?");
    expect(choices()).toEqual(["Pottery", "Weaving"]);
    expect(getSectionTitle(section)).toBe("General Profile");
    expect(getDescription(section)).toBe("Basic artisan info");

    setSurveyLanguage("hi");
    expect(getQuestionLabel(question)).toBe("मुख्य शिल्प?");
    expect(choices()).toEqual(["मिट्टी के बर्तन", "बुनाई"]);

    setSurveyLanguage("mwr");
    expect(getQuestionLabel(question)).toBe("मुख कारीगरी?");
    expect(choices()).toEqual(["माटी रा बासण", "बुणगारी"]);
    expect(getSectionTitle(section)).toBe("सामान्य पिछाण");
    expect(getDescription(section)).toBe("कारीगर री मूळ जाणकारी");
  });

  it("puts the survey's own wording before the app's Hindi", async () => {
    const { surveyText, getQuestionLabel } = await load();
    expect(getQuestionLabel({ label_en: "Next", label_translations: { hi: "आगे" } })).toBe("आगे");
    // the map holds the English where the survey has no translation
    expect(getQuestionLabel({ label_en: "Next", label_translations: { hi: "Next" } })).toBe("अगला");
    expect(surveyText("Next")).toBe("अगला");
    expect(surveyText("Row {0}", [2])).toBe("Row 2");
  });

  // window.__messages is in the account's Frappe language, whatever language the survey is shown in
  it("shows no Hindi in a Marwari survey to a surveyor with a Hindi account", async () => {
    document.documentElement.lang = "hi";
    window.__messages = { Other: "अन्य", Well: "कुआँ" };
    try {
      const { setSurveyLanguage, getOptionLabel } = await load();
      const other = { label: "Other", translations: { hi: "कोई और", mwr: "दूजो" } };
      const well = { label: "Well", translations: { hi: "Well", mwr: "Well" } };
      setSurveyLanguage("mwr");
      expect(getOptionLabel(other)).toBe("दूजो");
      expect(getOptionLabel(well)).toBe("Well");
      setSurveyLanguage("hi");
      expect(getOptionLabel(other)).toBe("कोई और");
      expect(getOptionLabel(well)).toBe("कुआँ");
    } finally {
      delete window.__messages;
    }
  });
});
