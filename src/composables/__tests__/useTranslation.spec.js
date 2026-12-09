import { describe, it, expect, beforeEach } from "vitest";
import { useTranslation } from "../useTranslation";

describe("useTranslation composable - Dynamic Languages & Field-Level Resolution", () => {
  beforeEach(() => {
    if (typeof localStorage !== "undefined") {
      localStorage.clear();
    }
  });

  it("initializes with default language and allows setSupportedLanguages", () => {
    const { currentLang, supportedLanguages, setSupportedLanguages, setLanguage } = useTranslation();

    setSupportedLanguages([
      { code: "en", label: "English", is_default: false },
      { code: "hi", label: "हिन्दी", is_default: true },
      { code: "mwr", label: "मारवाड़ी (Marwari)", is_default: false },
    ]);

    expect(supportedLanguages.value).toHaveLength(3);
    expect(supportedLanguages.value.map((l) => l.code)).toEqual(["en", "hi", "mwr"]);

    setLanguage("mwr");
    expect(currentLang.value).toBe("mwr");
  });

  it("toggles between supported project languages in round-robin sequence", () => {
    const { currentLang, supportedLanguages, setSupportedLanguages, setLanguage, toggleLanguage } = useTranslation();

    setSupportedLanguages([
      { code: "en", label: "English" },
      { code: "hi", label: "Hindi" },
      { code: "mwr", label: "Marwari" },
    ]);

    setLanguage("en");
    expect(currentLang.value).toBe("en");

    toggleLanguage();
    expect(currentLang.value).toBe("hi");

    toggleLanguage();
    expect(currentLang.value).toBe("mwr");

    toggleLanguage();
    expect(currentLang.value).toBe("en");
  });

  it("resolves question labels from label_translations dynamically for any language", () => {
    const { currentLang, setLanguage, getQuestionLabel } = useTranslation();

    const question = {
      question_code: "Q_ART_EXP",
      label_en: "Years of experience?",
      label_translations: {
        hi: "अनुभव के वर्ष?",
        mwr: "अनुभव रा कित्ता साल?",
      },
    };

    setLanguage("en");
    expect(getQuestionLabel(question)).toBe("Years of experience?");

    setLanguage("hi");
    expect(getQuestionLabel(question)).toBe("अनुभव के वर्ष?");

    setLanguage("mwr");
    expect(getQuestionLabel(question)).toBe("अनुभव रा कित्ता साल?");
  });

  it("resolves option choices from options_translations dynamically for any language", () => {
    const { currentLang, setLanguage, getOptionLabel } = useTranslation();

    const question = {
      question_code: "Q_CRAFT",
      options: ["Pottery", "Weaving"],
      options_translations: {
        hi: ["मिट्टी के बर्तन", "बुनाई"],
        mwr: ["माटी रा बासण", "बुणगारी"],
      },
    };

    setLanguage("en");
    expect(getOptionLabel("Pottery", question)).toBe("Pottery");
    expect(getOptionLabel("Weaving", question)).toBe("Weaving");

    setLanguage("hi");
    expect(getOptionLabel("Pottery", question)).toBe("मिट्टी के बर्तन");
    expect(getOptionLabel("Weaving", question)).toBe("बुनाई");

    setLanguage("mwr");
    expect(getOptionLabel("Pottery", question)).toBe("माटी रा बासण");
    expect(getOptionLabel("Weaving", question)).toBe("बुणगारी");
  });

  it("resolves section title and description from dynamic translation maps", () => {
    const { currentLang, setLanguage, getSectionTitle, getSectionDescription } = useTranslation();

    const section = {
      section_code: "SEC_1",
      section_title: "General Profile",
      description: "Basic artisan info",
      section_title_translations: {
        mwr: "सामान्य पिछाण",
      },
      description_translations: {
        mwr: "कारीगर री मूळ जाणकारी",
      },
    };

    setLanguage("en");
    expect(getSectionTitle(section)).toBe("General Profile");
    expect(getSectionDescription(section)).toBe("Basic artisan info");

    setLanguage("mwr");
    expect(getSectionTitle(section)).toBe("सामान्य पिछाण");
    expect(getSectionDescription(section)).toBe("कारीगर री मूळ जाणकारी");
  });
});
