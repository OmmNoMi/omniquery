import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import QuestionCard from "../survey/QuestionCard.vue";
import GroupedQuestionCard from "../survey/GroupedQuestionCard.vue";
import MatrixQuestionCard from "../survey/MatrixQuestionCard.vue";
import QuestionField from "../survey/QuestionField.vue";
import { useTranslation } from "../../composables/useTranslation";
import { setLanguages } from "../../../test/support/languages";

// One question field draws every control: on a card of its own, in a group's row and in a matrix cell.
const mounted = [];
const show = (component, props) => {
  mounted.push(mount(component, { props, attachTo: document.body }));
  return mounted.at(-1);
};
beforeEach(() => setLanguages(useTranslation(), "en"));
afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  setLanguages(useTranslation(), "hi");
});

const q = (question_code, field_type, extra = {}) => ({ question_code, label_en: question_code, field_type, ...extra });
const group = (questions, responses = {}, extra = {}) =>
  show(GroupedQuestionCard, { group: { group_code: "g", title: "Group", questions }, responses, ...extra });
const row = (wrapper, code) => wrapper.find(`#qc_${code}`);
const press = (el, key) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  (el.element || el).dispatchEvent(event);
  return event;
};

const TYPES = [
  ["Text", {}, "input[type=text]"],
  ["Long Text", {}, "textarea"],
  ["Integer", {}, "input[type=number]"],
  ["Decimal", {}, "input[type=number][step=any]"],
  ["Currency (INR)", {}, "input"],
  ["Date", {}, "input[type=date]"],
  ["Time", {}, "input[type=time]"],
  ["Phone", {}, "input[type=tel]"],
  ["Check", {}, "[role=radiogroup] [role=radio]"],
  ["Select", { options: ["A", "B", "C"] }, "[role=radiogroup] [role=radio]"],
  ["Multiple Choice (Checkbox)", { options: ["A", "B"] }, "[role=group] [role=checkbox]"],
  ["Integer", { control_variant: "Year" }, "[role=radiogroup] [role=radio]"],
  ["Range (Slider)", {}, "[role=radio]"],
  ["Rating (1-5)", {}, "[role=radio]"],
];

describe("every kind of question", () => {
  it.each(TYPES)("%s %o has the same control on a card and in a group's row", (type, extra, control) => {
    expect(show(QuestionCard, { question: q("one", type, extra), modelValue: "" }).find(control).exists()).toBe(true);
    expect(row(group([q("one", type, extra)]), "one").find(control).exists()).toBe(true);
  });

  it.each(TYPES)("%s %o is one Tab stop in a group's row", (type, extra) => {
    const stops = row(group([q("one", type, extra)]), "one")
      .findAll("input, textarea, button, [role=slider]")
      .filter((el) => el.element.tabIndex >= 0);
    expect(stops).toHaveLength(1);
  });
});

describe("a group's row", () => {
  it("shows ₹ on money, in a number box that stores a number's text and is named after the row", () => {
    const wrapper = group([q("rent", "Currency (INR)", { label_en: "a. Shop rent" }), q("cows", "Integer")]);
    expect(row(wrapper, "rent").text()).toContain("₹");
    expect(row(wrapper, "cows").text()).not.toContain("₹");
    const input = row(wrapper, "rent").find("input");
    expect(input.attributes("type")).toBe("number");
    expect(document.getElementById(input.attributes("aria-labelledby")).textContent).toContain("Shop rent");
    input.setValue("250");
    expect(wrapper.emitted("update-response").at(-1)[0]).toMatchObject({ code: "rent" });
    expect(Number(wrapper.emitted("update-response").at(-1)[0].value)).toBe(250);
    expect(wrapper.emitted("answered")).toBeUndefined();
  });

  it("keeps a list where several can be chosen, and unticks", async () => {
    const wrapper = group([q("uses", "Multiple Choice (Checkbox)", { options: ["A", "B"] })], { uses: ["A"] });
    const boxes = wrapper.findAll("[role=checkbox]");
    await boxes[1].trigger("click");
    await boxes[0].trigger("click");
    expect(wrapper.emitted("update-response").map(([e]) => e.value)).toEqual([["A", "B"], []]);
    expect(wrapper.emitted("answered")).toBeUndefined();
  });

  it("shows an old single answer as chosen once several can be, and adds to it", async () => {
    const wrapper = group([q("uses", "Multiple Choice (Checkbox)", { options: ["A", "B"] })], { uses: "A" });
    const boxes = wrapper.findAll("[role=checkbox]");
    expect(boxes.map((box) => box.attributes("aria-checked"))).toEqual(["true", "false"]);
    await boxes[1].trigger("click");
    expect(wrapper.emitted("update-response").at(-1)[0].value).toEqual(["A", "B"]);
  });

  // Enter from the question before looks for it (useSurveyApp)
  it("marks the location button as what answers the question", () => {
    expect(group([q("shop", "Geolocation")]).get("[data-answer-button]").element.tagName).toBe("BUTTON");
  });

  it("asks for a location for its own row, and says why the last try failed there", async () => {
    const wrapper = group([q("shop", "Geolocation"), q("home", "Geolocation")], {}, {
      locationProps: (code) => (code === "home" ? { gpsAlert: { title: "Location is off", description: "" } } : {}),
    });
    expect(row(wrapper, "home").text()).toContain("Location is off");
    expect(row(wrapper, "shop").text()).not.toContain("Location is off");
    await row(wrapper, "home").find("button").trigger("click");
    expect(wrapper.emitted("capture-gps")).toEqual([["home"]]);
  });

  it.each(TYPES.filter(([type]) => type !== "Long Text"))("%s %o: Enter moves on once, Up and Down between rows", (type, extra) => {
    const wrapper = group([q("above", "Text"), q("one", type, extra), q("below", "Text")]);
    const control = () => row(wrapper, "one").findAll("input, button").find((el) => el.element.tabIndex >= 0);
    control().element.focus();
    press(control(), "Enter");
    expect(wrapper.emitted("next")).toHaveLength(1);
    expect(wrapper.emitted("next")[0][0].question_code).toBe("one");
    expect(wrapper.emitted("update-response")).toBeUndefined();
    press(control(), "ArrowDown");
    expect(document.activeElement).toBe(row(wrapper, "below").find("input").element);
    control().element.focus();
    press(control(), "ArrowUp");
    expect(document.activeElement).toBe(row(wrapper, "above").find("input").element);
    expect(wrapper.emitted("update-response")).toBeUndefined();
  });

  it("leaves a long answer its own Enter, Up and Down", () => {
    const wrapper = group([q("one", "Long Text"), q("below", "Text")]);
    const area = wrapper.find("textarea");
    for (const key of ["Enter", "ArrowDown", "ArrowUp"]) expect(press(area, key).defaultPrevented, key).toBe(false);
    expect(wrapper.emitted("next")).toBeUndefined();
  });

  it("steps a number with Left and Right, never below 0", () => {
    const wrapper = group([q("cows", "Integer"), q("goats", "Decimal")], { cows: 0, goats: 2 });
    press(row(wrapper, "cows").find("input"), "ArrowLeft");
    press(row(wrapper, "cows").find("input"), "ArrowRight");
    press(row(wrapper, "goats").find("input"), "ArrowLeft");
    expect(wrapper.emitted("update-response").map(([e]) => e.value)).toEqual([0, 1, 1]);
  });
});

describe("the cards", () => {
  it("a card's money has amounts to add and its number does not change on Up or Down", () => {
    const money = show(QuestionCard, { question: q("rent", "Currency (INR)"), modelValue: "" });
    expect(money.text()).toContain("₹");
    expect(money.findAll("button").some((b) => b.text().includes("500"))).toBe(true);
    const number = show(QuestionCard, { question: q("cows", "Integer"), modelValue: 3 }).find("input");
    for (const key of ["ArrowUp", "ArrowDown"]) expect(press(number, key).defaultPrevented).toBe(true);
  });

  it("a matrix draws its cells with the same field", () => {
    const wrapper = show(MatrixQuestionCard, { question: q("grid", "Dynamic Grid"), modelValue: {} });
    expect(wrapper.findAllComponents(QuestionField).length).toBeGreaterThan(0);
    expect(wrapper.findAll("[data-cell]").length).toBe(wrapper.findAllComponents(QuestionField).length);
  });
});
