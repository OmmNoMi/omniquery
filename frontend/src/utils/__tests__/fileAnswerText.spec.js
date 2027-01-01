import { describe, it, expect, beforeEach } from "vitest";
import { answerRows } from "../answerRows";
import { useTranslation } from "../../composables/useTranslation";
import { setLanguages } from "../../../test/support/languages";
import { REQUIRED_ERROR, errorText } from "../requiredMessage";

const __ = (text) => text;

describe("a photo or signature in words", () => {
  const questions = [
    { question_code: "shop", question_label: "Shop front", field_type: "Photo Upload" },
    { question_code: "sign", question_label: "Consent", field_type: "Digital Signature" },
  ];
  const translate = useTranslation();
  const rowsOf = (responses) => answerRows({ questions }, responses, translate);
  beforeEach(() => setLanguages(translate, "en"));

  it("is listed by what it is, with the file to show", () => {
    const [shop, sign] = rowsOf({ shop: { file: "a.webp" }, sign: { file: "b.webp" } });
    expect([shop.lines, shop.file]).toEqual([["Photo"], "a.webp"]);
    expect([sign.lines, sign.file]).toEqual([["Signature"], "b.webp"]);
  });

  it("shows a typed name as the name", () => {
    const [row] = rowsOf({ sign: "Asha Devi" });
    expect([row.lines, row.file]).toEqual([["Asha Devi"], ""]);
  });

  it("asks for what the control takes when it is required", () => {
    expect(errorText(__, REQUIRED_ERROR, "photo", "Shop front")).toBe("Take or choose a photo");
    expect(errorText(__, REQUIRED_ERROR, "signature", "Consent")).toBe("Sign, or type the name");
  });
});
