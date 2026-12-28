import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import QuestionCard from "../survey/QuestionCard.vue";
import MatrixQuestionCard from "../survey/MatrixQuestionCard.vue";
import FCombobox from "../common/FCombobox.vue";
import FCurrencyInput from "../common/FCurrencyInput.vue";
import FRating from "../common/FRating.vue";
import FRangeSlider from "../common/FRangeSlider.vue";
import GroupedQuestionCard from "../survey/GroupedQuestionCard.vue";
import { fakeScreen } from "../../test/matchMedia";
import { useTranslation } from "../../composables/useTranslation";
import { setLanguages } from "../../../test/support/languages";

beforeEach(() => setLanguages(useTranslation(), "en"));

// A ref on a frappe-ui component holds the component, not its element. TextInput has a focus() of
// its own; Button has none, so unrefElement() reads its <button>.

const press = (key) => focused().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

let wrapper;
const mountHere = (component, props) => (wrapper = mount(component, { props, attachTo: document.body }));
const focused = () => document.activeElement;

afterEach(() => wrapper?.unmount());

describe("focus reaches the element frappe-ui exposes", () => {
  // more than 7 options, so the card shows its quick search box
  const villages = ["Amer", "Bassi", "Chomu", "Dudu", "Jamwa Ramgarh", "Kotputli", "Phagi", "Sanganer"];
  const choiceQuestion = { question_code: "q_village", label_en: "Village", field_type: "Select", options: villages };

  it("puts a question card's focus in its search box", async () => {
    mountHere(QuestionCard, { question: choiceQuestion, modelValue: "" });
    wrapper.vm.focus();
    await nextTick();
    expect(focused()).toBe(wrapper.find("input[data-search-input]").element);
    expect(focused().getAttribute("enterkeyhint"), "a phone keyboard's Enter reads Search").toBe("search");
  });

  it("types into the search box from an option, with the caret after what was typed", async () => {
    mountHere(QuestionCard, { question: choiceQuestion, modelValue: "" });
    const option = wrapper.find("button[role=radio]");
    option.element.focus();
    const search = wrapper.find("input[data-search-input]").element;
    option.element.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true }));
    // already in the box before "k" narrows the options: the browser blurs a focused option as it is
    // filtered out, and focus leaving the card clears the search (jsdom does not, so check it here)
    expect(focused()).toBe(search);
    await nextTick();
    await nextTick();

    expect(focused()).toBe(search);
    expect(search.value).toBe("k");
    expect(search.selectionStart).toBe(1);
  });

  it("moves from the search box to the first option, and between options, with the arrow keys", async () => {
    mountHere(QuestionCard, { question: choiceQuestion, modelValue: "" });
    const options = wrapper.findAll("button[role=radio]").map((o) => o.element);
    wrapper.find("input[data-search-input]").element.focus();
    press("ArrowDown");
    expect(focused()).toBe(options[0]);
    press("ArrowRight");
    expect(focused()).toBe(options[1]);
  });

  it("moves focus to the option a number key picks, when there is no search box", async () => {
    mountHere(QuestionCard, { question: { ...choiceQuestion, options: villages.slice(0, 3) }, modelValue: "" });
    const options = wrapper.findAll("button[role=radio]").map((o) => o.element);
    options[0].focus();
    press("3");
    expect(focused()).toBe(options[2]);
  });

  it("keeps what is typed in the search box while it narrows the options", async () => {
    mountHere(QuestionCard, { question: choiceQuestion, modelValue: "" });
    const search = wrapper.find("input[data-search-input]");
    await search.setValue("ph");
    await nextTick();
    expect(search.element.value).toBe("ph");
    const shown = wrapper.findAll("button[role=radio]");
    expect(shown).toHaveLength(1);
    expect(shown[0].text()).toContain("Phagi");
  });

  it("clears the search when the card moves to another question", async () => {
    mountHere(QuestionCard, { question: choiceQuestion, modelValue: "" });
    await wrapper.find("input[data-search-input]").setValue("ph");
    await wrapper.setProps({ question: { ...choiceQuestion, question_code: "q_block" } });
    expect(wrapper.find("input[data-search-input]").element.value).toBe("");
    expect(wrapper.findAll("button[role=radio]")).toHaveLength(villages.length);
  });

  it("puts a matrix's focus in its first cell, not on the card", async () => {
    mountHere(MatrixQuestionCard, { question: { question_code: "q_capital", label_en: "Capital source" }, modelValue: {} });
    await nextTick();
    wrapper.vm.focus();
    expect(focused().matches("input, select, button"), `focus is on ${focused().outerHTML.slice(0, 80)}`).toBe(true);
  });

  // focus mode goes to a question through this focus()
  it("puts the focus of a matrix with years on the year in use, and Enter goes to its first cell", async () => {
    mountHere(MatrixQuestionCard, { question: { question_code: "q_turnover", label_en: "Turnover" }, modelValue: {} });
    const years = wrapper.findAll("[role=radio]").map((y) => y.element);
    wrapper.vm.focus();
    expect(focused()).toBe(years[0]);
    press("ArrowLeft");
    await nextTick();
    expect(focused().textContent, "the arrow keys go round, through Add Instance").toContain("Add Instance");
    expect(focused().tabIndex, "which is no Tab stop of its own").toBe(-1);
    press("ArrowLeft");
    await nextTick();
    expect(focused()).toBe(years[2]);
    expect(years.map((y) => y.tabIndex), "one Tab stop").toEqual([-1, -1, 0]);
    wrapper.vm.focus();
    expect(focused()).toBe(years[2]);
    press("Enter");
    expect(focused().dataset.cell).toBe("0_0");
    expect(wrapper.emitted("update:modelValue"), "no answer changes").toBeUndefined();
    expect(wrapper.emitted("next")).toBeUndefined();
  });

  describe("a matrix renders a table on a wide screen and cards on a narrow one, never both (#118)", () => {
    const matrix = {
      question_code: "q_herd",
      label_en: "Herd by season",
      field_type: "Matrix",
      // the card reads rows and columns, not the *_schema_json fields (ROADMAP)
      columns: [{ key: "count", label: "Count", type: "number" }],
      rows: [{ id: "summer", label: "Summer" }, { id: "winter", label: "Winter" }],
    };
    // the table shows from Tailwind's sm breakpoint (640px) up; the fake answers each query against
    // the screen width, so a wrong breakpoint or direction shows
    let screen;
    const screenIsWide = (wide) => (screen = fakeScreen({ width: wide ? 1024 : 375 }));
    // as turning a phone on its side does
    const resize = async (wide) => {
      await screen.change({ width: wide ? 1024 : 375 });
      await nextTick();
    };
    let outside;
    afterEach(() => {
      outside?.remove();
      outside = null;
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    for (const [wide, layout, other] of [[true, "table", "cards"], [false, "cards", "table"]]) {
      it(`renders each cell once, in the ${layout}, on a ${wide ? "wide" : "narrow"} screen`, async () => {
        screenIsWide(wide);
        mountHere(MatrixQuestionCard, { question: matrix, modelValue: {} });
        await nextTick();
        expect(wrapper.findAll(`[data-matrix-layout=${other}]`)).toHaveLength(0);
        expect(wrapper.findAll("[data-cell]").map((c) => c.attributes("data-cell"))).toEqual(["0_0", "1_0"]);
        expect(wrapper.findAll(`[data-matrix-layout=${layout}] [data-cell]`)).toHaveLength(2);
      });
    }

    it("keeps focus on the same cell, and scrolls to it, when the screen crosses the breakpoint", async () => {
      screenIsWide(true);
      mountHere(MatrixQuestionCard, { question: matrix, modelValue: {} });
      await nextTick();
      wrapper.find('[data-matrix-layout=table] [data-cell="1_0"]').element.focus();
      const scrolledTo = [];
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function () {
        scrolledTo.push(this);
      });

      await resize(false);
      const card = wrapper.find('[data-matrix-layout=cards] [data-cell="1_0"]').element;
      expect(focused()).toBe(card);
      expect(scrolledTo).toEqual([card]);
      await resize(true);
      expect(focused()).toBe(wrapper.find('[data-matrix-layout=table] [data-cell="1_0"]').element);
    });

    it("scrolls to the cell only once the matrices above it have swapped too", async () => {
      screenIsWide(true);
      // mounted after the focused one, so a listener of its own would hear the change after it
      mountHere(MatrixQuestionCard, { question: matrix, modelValue: {} });
      const spot = document.createElement("div");
      document.body.prepend(spot);
      const above = mount(MatrixQuestionCard, { props: { question: matrix, modelValue: {} }, attachTo: spot });
      await nextTick();
      wrapper.find('[data-cell="1_0"]').element.focus();
      // how many tables are left on the page when the page is scrolled to the cell
      const tablesLeft = [];
      vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {
        tablesLeft.push(document.querySelectorAll("[data-matrix-layout=table]").length);
      });

      try {
        await resize(false);
        expect(tablesLeft).toEqual([0]);
      } finally {
        above.unmount();
        spot.remove();
      }
    });

    it("moves focus from a cell's stepper button to that cell when the layout swaps", async () => {
      screenIsWide(true);
      mountHere(MatrixQuestionCard, { question: matrix, modelValue: {} });
      await nextTick();
      // a desktop browser focuses a button it clicks
      const increase = useTranslation().__("Increase");
      const plus = wrapper.findAll("[data-matrix-layout=table] button").filter((b) => b.attributes("aria-label")?.startsWith(increase))[1];
      plus.element.focus();

      await resize(false);
      expect(focused()).toBe(wrapper.find('[data-matrix-layout=cards] [data-cell="1_0"]').element);
    });

    it("leaves focus alone when the layout swaps while it is in another matrix", async () => {
      screenIsWide(true);
      mountHere(MatrixQuestionCard, { question: matrix, modelValue: {} });
      await nextTick();
      outside = document.createElement("button");
      outside.dataset.cellArea = "1_0";
      document.body.append(outside);
      outside.focus();

      await resize(false);
      expect(focused()).toBe(outside);
    });

    it("moves between the rows of a dropdown column", async () => {
      screenIsWide(true);
      const withSelect = { ...matrix, columns: [{ key: "breed", label: "Breed", type: "select", options: ["Gir", "Sahiwal"] }] };
      mountHere(MatrixQuestionCard, { question: withSelect, modelValue: {} });
      await nextTick();
      const cells = wrapper.findAll("[data-matrix-layout=table] button[data-cell]").map((c) => c.element);
      expect(cells).toHaveLength(2);

      wrapper.vm.focus();
      expect(focused()).toBe(cells[0]);
      press("ArrowDown");
      expect(focused()).toBe(cells[1]);
    });

    for (const [wide, layout] of [[true, "table"], [false, "cards"]]) {
      it(`keeps focus and arrow keys in the ${layout} on a ${wide ? "wide" : "narrow"} screen`, async () => {
        screenIsWide(wide);
        mountHere(MatrixQuestionCard, { question: matrix, modelValue: {} });
        await nextTick();
        const cells = wrapper.findAll(`[data-matrix-layout=${layout}] input[type=number]`).map((c) => c.element);
        expect(cells).toHaveLength(2);

        wrapper.vm.focus();
        expect(focused()).toBe(cells[0]);
        focused().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        expect(focused()).toBe(cells[1]);
      });
    }
  });

  it("opens a combobox into its search box and closes it back to its trigger", async () => {
    mountHere(FCombobox, { modelValue: "", options: [{ label: "Jaipur", value: "JPR" }] });
    const trigger = wrapper.find('button[role="combobox"]');
    await trigger.trigger("click");
    await nextTick();
    expect(focused().tagName).toBe("INPUT");

    await wrapper.find("input").trigger("keydown", { key: "Escape" });
    expect(focused()).toBe(trigger.element);
  });

  it("puts a currency field's focus in its input", () => {
    mountHere(FCurrencyInput, { id: "q_revenue", modelValue: 0, increments: [100] });
    wrapper.vm.focus();
    expect(focused()).toBe(wrapper.find("#q_revenue").element);
  });

  it("moves between a currency field's amount chips with the arrow keys", () => {
    mountHere(FCurrencyInput, { id: "q_revenue", modelValue: 0, increments: [100, 500] });
    const chips = wrapper.findAll("button").filter((b) => b.text().startsWith("+")).map((b) => b.element);
    chips[0].focus();
    press("ArrowRight");
    expect(focused()).toBe(chips[1]);
  });

  it("adds an amount with Space, then Enter goes to the box and Enter there moves on", () => {
    mountHere(FCurrencyInput, { id: "q_revenue", modelValue: 5000, increments: [100, 5000] });
    const chip = wrapper.findAll("button").find((b) => b.text() === "+₹5,000").element;
    chip.focus();
    press(" ");
    expect(wrapper.emitted("update:modelValue")).toEqual([[10000]]);
    press("Enter");
    expect(focused()).toBe(wrapper.find("#q_revenue").element);
    expect(wrapper.emitted("enter")).toBeUndefined();
    press("Enter");
    expect(wrapper.emitted("enter")).toHaveLength(1);
    expect(wrapper.emitted("update:modelValue"), "Enter adds nothing").toHaveLength(1);
  });

  it("puts focus in the amount box after Clear, which goes away with the amount", async () => {
    mountHere(FCurrencyInput, { id: "q_revenue", modelValue: 5000, increments: [100] });
    const clear = wrapper.findAll("button").find((b) => b.text() === "Clear");
    clear.element.focus();
    await clear.trigger("click");
    expect(wrapper.emitted("update:modelValue")).toEqual([[""]]);
    expect(focused()).toBe(wrapper.find("#q_revenue").element);
  });

  // The browser changes a number box on Up and Down unless the key's default is stopped
  for (const field_type of ["Integer", "Decimal", "Currency (INR)"]) {
    it(`leaves a ${field_type} question's number alone on Up and Down`, () => {
      mountHere(QuestionCard, { question: { question_code: "rent", label_en: "Rent", field_type }, modelValue: 5000 });
      for (const key of ["ArrowUp", "ArrowDown"]) {
        const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        wrapper.find("#q_input_rent").element.dispatchEvent(e);
        expect(e.defaultPrevented, key).toBe(true);
      }
      expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    });
  }

  it("scrolls a combobox's highlighted option into view", async () => {
    const options = ["Amer", "Bassi", "Chomu"].map((v) => ({ label: v, value: v }));
    mountHere(FCombobox, { modelValue: "", options });
    await wrapper.find('button[role="combobox"]').trigger("click");
    await nextTick();
    const scrolled = [];
    for (const option of wrapper.findAll("[role=option]")) option.element.scrollIntoView = () => scrolled.push(option.text());
    await wrapper.find("input").trigger("keydown", { key: "ArrowDown" });
    await nextTick();
    expect(scrolled).toEqual(["Bassi"]);
  });

  it("keeps focus on the star a rating moves to", async () => {
    mountHere(FRating, { modelValue: 1, maxStars: 5 });
    const stars = wrapper.findAll("[role=radio]").map((s) => s.element);
    stars[0].focus();
    press("ArrowRight");
    await nextTick();
    expect(focused()).toBe(stars[1]);
  });

  it("keeps focus on the step a button scale moves to", async () => {
    mountHere(FRangeSlider, { modelValue: 1, min: 1, max: 5, step: 1, format: "buttons" });
    const steps = wrapper.findAll("[role=radio]").map((s) => s.element);
    steps[0].focus();
    press("ArrowRight");
    await nextTick();
    expect(focused()).toBe(steps[1]);
  });

  it("moves between a grouped card's options, and down to the next question's", () => {
    const yesNo = (code) => ({ question_code: code, label_en: code, field_type: "Single Choice (Radio)", options: ["Yes", "No"] });
    mountHere(GroupedQuestionCard, { group: { group_code: "g_assets", questions: [yesNo("q_cow"), yesNo("q_goat")] }, responses: {} });
    const [cowYes, cowNo, goatYes] = wrapper.findAll("[role=radio]").map((o) => o.element);
    cowYes.focus();
    press("ArrowRight");
    expect(focused()).toBe(cowNo);
    press("ArrowDown");
    expect(focused()).toBe(goatYes);
  });

  describe("a group of rows", () => {
    const number = (code) => ({ question_code: code, label_en: code, field_type: "Integer" });
    const rows = [
      number("q_adults"),
      { question_code: "q_cow", label_en: "q_cow", field_type: "Single Choice (Radio)", options: ["Yes", "No"] },
      { question_code: "q_block", label_en: "Block", field_type: "Single Choice (Radio)", options: { Jaipur: ["Amer"] }, parent_question: "q_district" },
      { question_code: "q_note", label_en: "q_note", field_type: "Text" },
    ];
    const mountRows = (questions = rows, responses = {}) => mountHere(GroupedQuestionCard, { group: { group_code: "g_rows", questions }, responses });
    const control = (code) => wrapper.find(`#qc_${code} input, #qc_${code} [role=radio][tabindex="0"]`).element;

    it("has one Tab stop in every row", () => {
      mountRows([number("q_adults"), number("q_children"), rows[1], rows[3]]);
      for (const row of wrapper.findAll("[data-subquestion-code]")) {
        const stops = row.findAll("input, button").filter((el) => el.element.tabIndex >= 0);
        expect(stops.length, row.attributes("id")).toBe(1);
      }
    });

    it("names each number box and its buttons after their row", () => {
      mountRows();
      expect(control("q_adults").getAttribute("aria-labelledby")).toBe("sub_label_q_adults");
      const labels = wrapper.findAll("#qc_q_adults button").map((b) => b.attributes("aria-label"));
      expect(labels.every((label) => label.includes("q_adults"))).toBe(true);
    });

    it("moves between rows of any kind with Up and Down, leaving the number alone", () => {
      mountRows([rows[0], rows[1], rows[3]]);
      control("q_adults").focus();
      press("ArrowUp");
      expect(focused(), "the first row is the end").toBe(control("q_adults"));
      for (const code of ["q_cow", "q_note", "q_note"]) {
        press("ArrowDown");
        expect(focused()).toBe(control(code));
      }
      press("ArrowUp");
      press("ArrowUp");
      expect(focused()).toBe(control("q_adults"));
      expect(wrapper.emitted("update-response")).toBeUndefined();
    });

    it("moves on with Enter from every row, and Space picks a choice", () => {
      mountRows([rows[0], rows[1], rows[3]]);
      for (const code of ["q_adults", "q_cow", "q_note"]) {
        control(code).focus();
        press("Enter");
        expect(wrapper.emitted("next").at(-1)[0].question_code).toBe(code);
      }
      expect(wrapper.emitted("update-response")).toBeUndefined();
      control("q_cow").focus();
      press(" ");
      // only picks it, as on a card of its own: Enter is what moves on
      expect(wrapper.emitted("update-response")).toEqual([[{ code: "q_cow", value: "Yes" }]]);
      expect(wrapper.emitted("answered")).toBeUndefined();
    });

    it("stays in the row while a number is typed or stepped", async () => {
      mountRows();
      await wrapper.find("#qc_q_adults input").setValue("12");
      await wrapper.findAll("#qc_q_adults button")[1].trigger("click");
      const values = wrapper.emitted("update-response").map(([answer]) => Number(answer.value));
      expect(values).toEqual(expect.arrayContaining([12, 1]));
      expect(wrapper.emitted("answered")).toBeUndefined();
    });

    it("steps a number with Left and Right, as its minus and plus do, and only a number", () => {
      mountRows([rows[0], rows[3]], { q_adults: 1 });
      control("q_adults").focus();
      press("ArrowRight");
      press("ArrowLeft");
      expect(wrapper.emitted("update-response")).toEqual([[{ code: "q_adults", value: 2 }], [{ code: "q_adults", value: 0 }]]);
      expect(wrapper.emitted("answered")).toBeUndefined();
      expect(focused()).toBe(control("q_adults"));
      control("q_note").focus();
      press("ArrowRight");
      expect(wrapper.emitted("update-response"), "text keeps its cursor keys").toHaveLength(2);
    });

    it("never steps a number below zero", () => {
      mountRows([rows[0]], { q_adults: 0 });
      control("q_adults").focus();
      press("ArrowLeft");
      expect(wrapper.emitted("update-response")).toEqual([[{ code: "q_adults", value: 0 }]]);
    });
  });

  it("steps a matrix's counts with Left and Right, and leaves its money and text to the cursor", () => {
    const columns = [{ key: "n", label: "Count", type: "number" }, { key: "rs", label: "Amount", type: "currency" }, { key: "t", label: "Note", type: "text" }];
    mountHere(MatrixQuestionCard, { question: { question_code: "q_m", label_en: "M", rows: [{ id: "r1", label: "One" }], columns }, modelValue: { r1__n: 1 } });
    const cell = (col) => wrapper.find(`input[data-cell="0_${col}"]`).element;
    cell(0).focus();
    press("ArrowRight");
    expect(wrapper.emitted("update:modelValue").at(-1)[0].r1__n).toBe(2);
    press("ArrowLeft");
    press("ArrowLeft");
    press("ArrowLeft");
    expect(wrapper.emitted("update:modelValue").at(-1)[0].r1__n).toBe(0);
    const sent = wrapper.emitted("update:modelValue").length;
    for (const col of [1, 2]) {
      cell(col).focus();
      press("ArrowRight");
    }
    expect(wrapper.emitted("update:modelValue")).toHaveLength(sent);
  });

  it("gives the years one Tab stop, arrow keys, and Enter to move on", async () => {
    mountHere(QuestionCard, { question: { question_code: "q_year", label_en: "Year", field_type: "Integer", control_variant: "Year" }, modelValue: "" });
    const years = wrapper.findAll("[role=radio]");
    expect(years).toHaveLength(5);
    expect(years.filter((y) => y.element.tabIndex >= 0)).toHaveLength(1);
    years[0].element.focus();
    press("ArrowRight");
    expect(focused()).toBe(years[1].element);
    expect(wrapper.emitted("update:modelValue").at(-1)).toEqual([Number(years[1].text())]);
    press("Enter");
    expect(wrapper.emitted("next")).toHaveLength(1);
  });
});
