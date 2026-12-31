import { describe, it, expect, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import QuestionCard from "../survey/QuestionCard.vue";
import GroupedQuestionCard from "../survey/GroupedQuestionCard.vue";
import MatrixQuestionCard from "../survey/MatrixQuestionCard.vue";
import { useTranslation } from "../../composables/useTranslation";
import { REQUIRED_ERROR } from "../../utils/requiredMessage";
import { PHONE_ERROR } from "../../utils/phone";
import { setLanguages } from "../../../test/support/languages";

// #23: a card shows one state at a time, and an empty required question says what to do. The
// field app starts in Hindi, so each check names the string through __() and the Hindi table.
const { __ } = useTranslation();
const setLanguage = (lang) => setLanguages(useTranslation(), lang);

const district = { question_code: "q_district", label_en: "District", field_type: "Select", options: ["Jaipur", "Jodhpur", "Kota"], is_mandatory: 1 };
const entrepreneur = { question_code: "q_entrepreneur", label_en: "Q2. Entrepreneur Name", field_type: "Data", is_mandatory: 1 };
const cashBook = { question_code: "q_cash_book", label_en: "Does the SHG keep a cash book?", field_type: "Select", options: ["Yes", "No"], is_mandatory: 1 };
const phone = { question_code: "respondent_phone", label_en: "Respondent Phone Number", field_type: "Phone", is_mandatory: 1 };
const surveyDate = { question_code: "q_date", label_en: "Date of visit", field_type: "Date", is_mandatory: 1 };

const card = (question, modelValue, errorMessage) => mount(QuestionCard, { props: { question, modelValue, errorMessage } });
const alertOf = (wrapper) => wrapper.find('[role="alert"]');

describe("Question card status and error copy (#23)", () => {
  afterEach(() => setLanguage("hi"));

  it("an answered question shows Answered and no alert", () => {
    const wrapper = card(entrepreneur, "Shree Ganesh Textiles", "");
    expect(alertOf(wrapper).exists()).toBe(false);
    expect(wrapper.text()).toContain(__("Answered"));
  });

  it("hides Answered while the surveyor types, but keeps its room, so leaving the field moves nothing", async () => {
    const wrapper = card(entrepreneur, "Shree Ganesh Textiles", "");
    const badge = () => wrapper.findAll("span.rounded-full").find((span) => span.text() === __("Answered"));
    expect(badge().classes()).not.toContain("invisible");
    await wrapper.find("input").trigger("focusin");
    expect(badge()?.classes(), "still in the page").toContain("invisible");
    await wrapper.find("input").trigger("focusout");
    expect(badge().classes()).not.toContain("invisible");
  });

  it("a filled question with an error shows the error and not Answered", () => {
    const wrapper = card(phone, "98765", PHONE_ERROR);
    expect(alertOf(wrapper).text()).toBe("10 अंकों का मोबाइल नंबर दर्ज करें");
    expect(wrapper.find("input").attributes("aria-invalid")).toBe("true");
    expect(wrapper.text()).not.toContain(__("Answered"));
  });

  it("an empty required question says what to do, in the surveyor's language", () => {
    expect(alertOf(card(district, "", REQUIRED_ERROR)).text()).toBe("जिला चुनें");
    expect(alertOf(card(entrepreneur, "", REQUIRED_ERROR)).text()).toBe("Entrepreneur Name दर्ज करें");
    setLanguage("en");
    expect(alertOf(card(district, "", REQUIRED_ERROR)).text()).toBe("Choose District");
    expect(alertOf(card(entrepreneur, "", REQUIRED_ERROR)).text()).toBe("Enter Entrepreneur Name");
    expect(alertOf(card(surveyDate, "", REQUIRED_ERROR)).text()).toBe("Choose Date of visit");
    expect(alertOf(card(phone, "", REQUIRED_ERROR)).text()).toBe("Enter a 10-digit mobile number");
  });

  it("a label that is a question gets a plain sentence, not the question glued on", () => {
    setLanguage("en");
    expect(alertOf(card(cashBook, "", REQUIRED_ERROR)).text()).toBe("Choose an answer");
    expect(alertOf(card({ ...entrepreneur, label_en: "What is the entrepreneur's name?" }, "", REQUIRED_ERROR)).text()).toBe("Enter an answer");
  });

  it("a phone number is asked for by its field type, not by its label", () => {
    setLanguage("en");
    const banking = { question_code: "q_banking", label_en: "Mobile banking app", field_type: "Data", is_mandatory: 1 };
    expect(alertOf(card(banking, "", REQUIRED_ERROR)).text()).toBe("Enter Mobile banking app");
  });

  it("any other error is shown as it is, translated", () => {
    setLanguage("en");
    expect(alertOf(card(entrepreneur, "Shree", "Expenses cannot exceed income")).text()).toBe("Expenses cannot exceed income");
  });

  it("a grouped sub-question says what to do too", () => {
    setLanguage("en");
    const group = { group_code: "g", title: "Contact", questions: [{ ...district, label_en: "a. District" }, entrepreneur, phone] };
    const errors = { q_district: REQUIRED_ERROR, q_entrepreneur: REQUIRED_ERROR, respondent_phone: PHONE_ERROR };
    const wrapper = mount(GroupedQuestionCard, { props: { group, responses: {}, validationErrors: errors } });
    expect(wrapper.find("#sub_err_q_district").text()).toBe("Choose District");
    expect(wrapper.find("#sub_err_q_entrepreneur").text()).toBe("Enter Entrepreneur Name");
    expect(wrapper.find("#sub_err_respondent_phone").text()).toBe("Enter a 10-digit mobile number");
  });
});

describe("A table says it is filled only when it is", () => {
  const rows = [{ id: "r1", label: "Rice" }, { id: "r2", label: "Wheat" }];
  const columns = [{ key: "kg", label: "Quantity", type: "number" }, { key: "price", label: "Price", type: "number" }];
  const crops = { question_code: "q_crops", label_en: "Crops", field_type: "Table", rows, columns };
  const grid = (modelValue, question = crops) => mount(MatrixQuestionCard, { props: { question, modelValue } }).text();
  const full = { r1__kg: 5, r1__price: 0, r2__kg: 3, r2__price: 40 };

  it("counts a row once every cell in it has an answer, 0 included", () => {
    expect(grid(full)).toContain(`2 / 2 ${__("filled")}`);
    expect(grid({ ...full, r2__price: "" })).toContain(`1 / 2 ${__("filled")}`);
  });

  it("says All items filled only for the whole table", () => {
    expect(grid(full)).toContain(__("All items filled"));
    expect(grid({ ...full, r2__price: "" })).not.toContain(__("All items filled"));
    expect(grid({ r1__kg: 5 })).not.toContain(__("All items filled"));
  });

  it("waits for every year of a table that repeats", () => {
    const yearly = { ...crops, enable_4d: true };
    const years = ["Year 1 (Current)", "Year 2 (Last Year)", "Year 3 (Prior Year)"];
    const filled = (some) => Object.fromEntries(some.flatMap((year) => Object.entries(full).map(([key, v]) => [`${year}__${key}`, v])));
    expect(grid(filled(years.slice(0, 1)), yearly)).toContain(`2 / 2 ${__("filled")}`);
    expect(grid(filled(years.slice(0, 1)), yearly)).not.toContain(__("All items filled"));
    expect(grid(filled(years), yearly)).toContain(__("All items filled"));
  });

  it("shows a year the surveyor added when they come back to the table", async () => {
    const yearly = { ...crops, enable_4d: true };
    const wrapper = mount(MatrixQuestionCard, { props: { question: yearly, modelValue: { "Year 5__r1__kg": 7 } } });
    const years = () => wrapper.findAll('[role="radio"]').map((year) => year.text());
    expect(years()).toHaveLength(4);
    expect(years()[3]).toBe("Year 5");
    await wrapper.find("[data-add-instance]").trigger("click");
    expect(years().slice(3)).toEqual(["Year 5", "Year 6"]);
  });
});
