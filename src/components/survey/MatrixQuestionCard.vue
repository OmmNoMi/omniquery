<template>
  <div
    ref="cardRef"
    data-matrix-question-card
    tabindex="-1"
    role="region"
    :aria-label="parsedMeta.text"
    :style="{ '--card-header-height': `${cardHeaderHeight}px` }"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
    @keydown.esc="onCardEscape"
    :class="questionCardClass({ notApplicable, error: errorMessage, focused: isFocused, completed: isCompleted })"
  >
    <!-- Header (Pinned / Sticky during scroll so user always knows the main question) -->
    <div ref="cardHeader" data-card-header class="question-card-header sticky top-[var(--app-header-height)] z-20">
      <div class="flex items-start gap-2.5 min-w-0 flex-1">
        <!-- Question Number Badge -->
        <span
          v-if="parsedMeta.number"
          class="question-number"
        >
          <span>{{ parsedMeta.number }}</span>
        </span>

        <div>
          <h3 class="question-title">
            {{ parsedMeta.text }}
            <span v-if="question.is_mandatory" class="text-rose-500 font-extrabold ml-0.5">*</span>
          </h3>
          <p v-if="questionDescription" class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {{ questionDescription }}
          </p>
        </div>
      </div>

      <!-- Right: Filled Count Pill -->
      <Badge v-bind="pillProps('gray')" class="shrink-0">
        {{ filledRowsCount }} / {{ matrixRows.length }} {{ __('filled') }}
      </Badge>
    </div>

    <!-- 4D Nested Matrix Instance Switcher (e.g. Years [2024 | 2025 | 2026] or Multiple Business Activities) -->
    <div v-if="is4DMatrix" role="toolbar" :aria-label="__('Dimension')" class="inset-box mb-3 p-1.5 flex items-center justify-between gap-1.5 flex-wrap">
      <div role="radiogroup" :aria-label="__('Dimension')" class="flex items-center gap-1 flex-wrap">
        <span aria-hidden="true" class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-2">
          {{ __('Dimension') }}:
        </span>
        <Button
          v-for="inst in matrixInstances"
          :key="inst"
          v-bind="choiceButtonProps(activeInstance === inst)"
          size="md"
          role="radio"
          :aria-checked="activeInstance === inst"
          :tabindex="activeInstance === inst ? 0 : -1"
          :data-card-entry="activeInstance === inst ? '' : undefined"
          :iconRight="isInstanceCompleted(inst) ? Check : undefined"
          :label="isInstanceCompleted(inst) ? `${inst}, ${__('Completed')}` : inst"
          @click="activeInstance = inst"
          @keydown="onInstanceKeydown($event, inst)"
        >
          {{ inst }}
        </Button>
      </div>

      <!-- 4D Toggle pill / add instance -->
      <Button
        variant="ghost"
        size="md"
        :iconLeft="Plus"
        :label="__('Add Instance')"
        tabindex="-1"
        data-add-instance
        @click="addCustomInstance"
        @keydown="onInstanceKeydown($event)"
      />
    </div>

    <!-- 3D / 4D Matrix Content: the table from Tailwind's sm breakpoint up, else one card per row.
      Only one is rendered, so every cell exists once (#118) -->
    <div v-if="showsTable" data-matrix-layout="table" class="card overflow-hidden">
      <table class="w-full text-left border-collapse">
        <thead>
          <tr class="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            <th class="py-2.5 px-3.5 w-1/4">
              {{ rowHeaderTitle }}
            </th>
            <th
              v-for="col in matrixColumns"
              :key="col.key"
              class="py-2.5 px-3"
            >
              {{ col.label }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 dark:divide-slate-800 text-xs-medium">
          <tr
            v-for="(row, rIdx) in matrixRows"
            :key="row.id"
            class="transition hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
          >
            <!-- Row Label Header -->
            <td class="py-2.5 px-3.5 font-bold text-slate-800 dark:text-slate-100 align-middle">
              <span class="inline-flex items-center gap-1.5">
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
                <span>{{ row.label }}</span>
              </span>
            </td>

            <!-- Columns for this Row -->
            <td
              v-for="(col, cIdx) in matrixColumns"
              :key="col.key"
              :data-cell-area="`${rIdx}_${cIdx}`"
              class="py-2 px-3 align-middle"
            >
              <!-- Number input / Stepper -->
              <div v-if="col.type === 'number'" class="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="md"
                  :icon="Minus"
                  :label="`${__('Decrease')}: ${cellLabel(row, col)}`"
                  tabindex="-1"
                  @click="stepCellValue(row.id, col.key, -1)"
                />
                <TextInput
                  :data-cell="`${rIdx}_${cIdx}`"
                  :aria-label="cellLabel(row, col)"
                  type="number"
                  :modelValue="getCellValue(row.id, col.key)"
                  @update:modelValue="(val) => updateCellValue(row.id, col.key, val)"
                  @keydown="onCellKeydown($event, rIdx, cIdx)"
                  enterkeyhint="next"
                  :placeholder="col.placeholder || '0'"
                  size="md"
                  variant="outline"
                  class="w-16 sm:w-20 [&_input]:text-center"
                />
                <Button
                  variant="outline"
                  size="md"
                  :icon="Plus"
                  :label="`${__('Increase')}: ${cellLabel(row, col)}`"
                  tabindex="-1"
                  @click="stepCellValue(row.id, col.key, 1)"
                />
              </div>

              <!-- Currency input -->
              <div v-else-if="col.type === 'currency'" class="w-full">
                <TextInput
                  :data-cell="`${rIdx}_${cIdx}`"
                  :aria-label="cellLabel(row, col)"
                  type="number"
                  :modelValue="getCellValue(row.id, col.key)"
                  @update:modelValue="(val) => updateCellValue(row.id, col.key, val)"
                  @keydown="onCellKeydown($event, rIdx, cIdx)"
                  enterkeyhint="next"
                  :placeholder="col.placeholder || '0'"
                  size="md"
                  variant="outline"
                  class="w-full [&_input]:text-right"
                >
                  <template #prefix><span class="text-ink-gray-6" aria-hidden="true">₹</span></template>
                </TextInput>
              </div>

              <!-- Select Dropdown -->
              <Select
                v-else-if="col.type === 'select'"
                :data-cell="`${rIdx}_${cIdx}`"
                :aria-label="cellLabel(row, col)"
                :options="cellOptions(col)"
                :modelValue="getCellValue(row.id, col.key)"
                @update:modelValue="(val) => chooseCellValue(row.id, col.key, val)"
                @keydown="onCellKeydown($event, rIdx, cIdx)"
                :placeholder="__('-- Select --')"
                variant="outline"
                class="w-full"
              />

              <!-- Standard Text Input -->
              <TextInput
                v-else
                :data-cell="`${rIdx}_${cIdx}`"
                :aria-label="cellLabel(row, col)"
                type="text"
                :modelValue="getCellValue(row.id, col.key)"
                @update:modelValue="(val) => updateCellValue(row.id, col.key, val)"
                @keydown="onCellKeydown($event, rIdx, cIdx)"
                enterkeyhint="next"
                :placeholder="col.placeholder || __('Enter text')"
                size="md"
                variant="outline"
                class="w-full"
              />
            </td>
          </tr>
        </tbody>
        <tfoot v-if="hasNumericColumns" class="bg-slate-50 dark:bg-slate-800/60 font-bold border-t-2 border-slate-200 dark:border-slate-700">
          <tr>
            <td class="py-2.5 px-3 text-xs uppercase text-slate-700 dark:text-slate-300">
              {{ __('Total') }}
            </td>
            <td
              v-for="col in matrixColumns"
              :key="'tot_' + col.key"
              class="py-2.5 px-3 text-xs text-right text-slate-900 dark:text-white"
            >
              <span v-if="col.type === 'number' || col.type === 'currency'">
                {{ col.type === 'currency' ? '₹' : '' }}{{ getColumnTotal(col.key).toLocaleString() }}
              </span>
              <span v-else class="text-slate-400 font-normal">-</span>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>

    <!-- Card-per-row layout for phones: no horizontal scroll -->
    <div v-else data-matrix-layout="cards" class="space-y-3">
      <div
        v-for="(row, rIdx) in matrixRows"
        :key="row.id"
        class="inset-box p-3.5 space-y-2.5"
      >
        <!-- Row Header Badge -->
        <div class="flex items-center justify-between border-b border-slate-200/80 dark:border-slate-700/80 pb-1.5">
          <span class="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
            <span>{{ row.label }}</span>
          </span>
          <Badge v-if="isRowCompleted(row.id)" v-bind="pillProps('green')">
            <template #prefix><Check /></template>
            {{ __('Done') }}
          </Badge>
        </div>

        <!-- Inputs for this row in mobile stack -->
        <div class="space-y-2">
          <div
            v-for="(col, cIdx) in matrixColumns"
            :key="col.key"
            :data-cell-area="`${rIdx}_${cIdx}`"
            class="flex items-center justify-between gap-2"
          >
            <label class="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex-1 leading-tight">
              {{ col.label }}
            </label>

            <!-- Number input / Stepper -->
            <div v-if="col.type === 'number'" class="flex items-center gap-1 shrink-0">
              <Button
                variant="outline"
                size="md"
                :icon="Minus"
                :label="`${__('Decrease')}: ${cellLabel(row, col)}`"
                tabindex="-1"
                @click="stepCellValue(row.id, col.key, -1)"
              />
              <TextInput
                :data-cell="`${rIdx}_${cIdx}`"
                :aria-label="cellLabel(row, col)"
                type="number"
                :modelValue="getCellValue(row.id, col.key)"
                @update:modelValue="(val) => updateCellValue(row.id, col.key, val)"
                @keydown="onCellKeydown($event, rIdx, cIdx)"
                enterkeyhint="next"
                :placeholder="col.placeholder || '0'"
                size="md"
                variant="outline"
                class="w-14 [&_input]:text-center"
              />
              <Button
                variant="outline"
                size="md"
                :icon="Plus"
                :label="`${__('Increase')}: ${cellLabel(row, col)}`"
                tabindex="-1"
                @click="stepCellValue(row.id, col.key, 1)"
              />
            </div>

            <!-- Currency input -->
            <div v-else-if="col.type === 'currency'" class="w-32 shrink-0">
              <TextInput
                :data-cell="`${rIdx}_${cIdx}`"
                :aria-label="cellLabel(row, col)"
                type="number"
                :modelValue="getCellValue(row.id, col.key)"
                @update:modelValue="(val) => updateCellValue(row.id, col.key, val)"
                @keydown="onCellKeydown($event, rIdx, cIdx)"
                enterkeyhint="next"
                :placeholder="col.placeholder || '0'"
                size="md"
                variant="outline"
                class="w-full [&_input]:text-right"
              >
                <template #prefix><span class="text-ink-gray-6" aria-hidden="true">₹</span></template>
              </TextInput>
            </div>

            <!-- Select Dropdown -->
            <Select
              v-else-if="col.type === 'select'"
              :data-cell="`${rIdx}_${cIdx}`"
              :aria-label="cellLabel(row, col)"
              :options="cellOptions(col)"
              :modelValue="getCellValue(row.id, col.key)"
              @update:modelValue="(val) => chooseCellValue(row.id, col.key, val)"
              @keydown="onCellKeydown($event, rIdx, cIdx)"
              :placeholder="__('-- Select --')"
              variant="outline"
              class="w-36 shrink-0"
            />

            <!-- Standard Text Input -->
            <TextInput
              v-else
              :data-cell="`${rIdx}_${cIdx}`"
              :aria-label="cellLabel(row, col)"
              type="text"
              :modelValue="getCellValue(row.id, col.key)"
              @update:modelValue="(val) => updateCellValue(row.id, col.key, val)"
              @keydown="onCellKeydown($event, rIdx, cIdx)"
              enterkeyhint="next"
              :placeholder="col.placeholder || __('Enter text')"
              size="md"
              variant="outline"
              class="w-36 shrink-0"
            />
          </div>
        </div>
      </div>

      <!-- Mobile Totals Summary Card -->
      <div v-if="hasNumericColumns" class="inset-box p-3">
        <div class="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
          {{ __('Matrix Summary Totals') }}
        </div>
        <div class="grid grid-cols-2 gap-2 text-xs">
          <div
            v-for="col in matrixColumns.filter(c => c.type === 'number' || c.type === 'currency')"
            :key="'m_tot_' + col.key"
            class="card flex flex-col p-2"
          >
            <span class="text-[10px] text-slate-500 dark:text-slate-400 font-medium truncate">{{ col.label }}</span>
            <span class="font-bold text-slate-900 dark:text-white">
              {{ col.type === 'currency' ? '₹' : '' }}{{ getColumnTotal(col.key).toLocaleString() }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- Card Footer -->
    <div class="flex items-center justify-between mt-3 pt-2 border-t border-slate-100 dark:border-slate-700">
      <!-- Input Type Badge (Bottom-Left) -->
      <Badge v-bind="pillProps('gray')" class="shrink-0">
        {{ is4DMatrix ? __('Nested Matrix (4D)') : __('Matrix (3D)') }}
      </Badge>

      <!-- Bottom-Right Status Badge -->
      <div class="min-h-[22px] flex items-center">
        <Badge v-if="notApplicable" v-bind="pillProps('gray')">
          <template #prefix><Ban /></template>
          {{ __('Not Applicable') }}
        </Badge>
        <Badge v-else-if="isCompleted && !isInputFocused" v-bind="pillProps('green')">
          <template #prefix><Check /></template>
          {{ __('All items filled') }}
        </Badge>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, reactive, watch, nextTick, useTemplateRef } from "vue";
import { Badge, Button, TextInput, Select } from "frappe-ui";
import { Check, Ban, Minus, Plus } from "lucide-vue-next";
import { choiceButtonProps } from "../../utils/choiceButton";
import { pillProps } from "../../utils/pill";
import { questionCardClass } from "../../utils/questionCard";
import { useTranslation } from "../../composables/useTranslation";
import { useCardEscape } from "../../composables/useCardEscape";
import { useRevealInPage } from "../../composables/useRevealInPage";
import { useScreenIsWide } from "../../composables/useScreenIsWide";
import { splitQuestionNumber } from "../../utils/questionLayout";
import { useElementSize } from "@vueuse/core";
import { isAnswered } from "../../utils/responsePayload";
import { stepOfKey } from "../../utils/numberStep";

const props = defineProps({
  question: {
    type: Object,
    required: true,
  },
  modelValue: {
    type: [Object, Array],
    default: () => ({}),
  },
  errorMessage: {
    type: String,
    default: "",
  },
  notApplicable: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(["update:modelValue", "answered", "next"]);
const { __, getDescription, getQuestionLabel } = useTranslation();
const questionDescription = computed(() => getDescription(props.question));

const cardRef = ref(null);
// The sticky header's height, as the cells' scroll margin (main.css), so a cell scrolled to lands below it
const { height: cardHeaderHeight } = useElementSize(useTemplateRef("cardHeader"), undefined, { box: "border-box" });
const onCardEscape = useCardEscape(cardRef);
const isFocused = ref(false);
const isInputFocused = ref(false);
// The table shows from Tailwind's sm breakpoint up and the cards below it, and only the layout on
// screen is rendered (#118). data-cell lands on the element that takes focus, since
// frappe-ui TextInput passes attrs to its input element and Select to its trigger button; a ref would
// hold the component, which has no focus().
const showsTable = useScreenIsWide();
const cardEntry = () => cardRef.value?.querySelector("[data-card-entry]");
const cellAt = (rIdx, cIdx) => cardRef.value?.querySelector(`[data-cell="${rIdx}_${cIdx}"]`);
// A phone turned on its side or a resized window swaps the layout and removes whatever had focus in
// it, a cell or its stepper button, so focus moves to that cell in the new layout and the page scrolls
// to it (the cards are much taller than the table) rather than focus dropping to the page. Every matrix
// swaps in the same render, so the page is scrolled once the ones above have grown too. A pre-flush
// watcher reads the focused cell's area before the old layout goes.
watch(showsTable, async () => {
  const area = document.activeElement?.closest?.("[data-cell-area]");
  if (!area || !cardRef.value?.contains(area)) return;
  const [rIdx, cIdx] = area.dataset.cellArea.split("_");
  await nextTick();
  moveTo(rIdx, cIdx);
});

// the grid's number and title, in the surveyor's language (#165)
const parsedMeta = computed(() => splitQuestionNumber(getQuestionLabel(props.question)));

// Row Header Title
const rowHeaderTitle = computed(() => {
  const code = (props.question.question_code || "").toLowerCase();
  if (code.includes("turnover") || code.includes("season")) return __("Season");
  if (code.includes("involvement") || code.includes("activity")) return __("Activity");
  if (code.includes("capital")) return __("Capital Source");
  return __("Category / Row");
});

// Matrix Rows Definition
const matrixRows = computed(() => {
  const code = (props.question.question_code || "").toLowerCase();
  if (code.includes("turnover") || code.includes("season")) {
    return [
      { id: "peak", label: __("Peak season") },
      { id: "average", label: __("Average") },
      { id: "lean", label: __("Lean") },
    ];
  }
  if (code.includes("involvement") || code.includes("activity")) {
    return [
      { id: "procurement", label: __("Raw Material Procurement") },
      { id: "production", label: __("Production / Processing") },
      { id: "selling", label: __("Selling / Marketing") },
      { id: "records", label: __("Record Keeping / Accounting") },
    ];
  }
  // a template's own rows and columns are shown in the surveyor's language (#165)
  if (props.question.rows && Array.isArray(props.question.rows)) {
    return props.question.rows.map((row) => ({ ...row, label: __(row.label) }));
  }
  return [
    { id: "item_1", label: __("Item 1") },
    { id: "item_2", label: __("Item 2") },
    { id: "item_3", label: __("Item 3") },
  ];
});

// Matrix Columns Definition
const matrixColumns = computed(() => {
  const code = (props.question.question_code || "").toLowerCase();
  if (code.includes("turnover") || code.includes("season")) {
    return [
      { key: "duration_months", label: __("Duration in months (count)"), type: "number", placeholder: "0" },
      { key: "monthly_sales", label: __("Monthly sales"), type: "currency", placeholder: "0" },
      { key: "monthly_profit", label: __("Monthly income profit (Net profit)"), type: "currency", placeholder: "0" },
    ];
  }
  if (code.includes("involvement") || code.includes("activity")) {
    return [
      {
        key: "involvement",
        label: __("Involvement"),
        type: "select",
        options: ["Regular", "Occasional", "Only respondent", "Not relevant"],
      },
      { key: "family_count", label: __("Family members involved #"), type: "number", placeholder: "0" },
      { key: "hired_count", label: __("Hired help #"), type: "number", placeholder: "0" },
    ];
  }
  if (props.question.columns && Array.isArray(props.question.columns)) {
    return props.question.columns.map((col) => ({ ...col, label: __(col.label) }));
  }
  return [
    { key: "col_1", label: __("Quantity / Count"), type: "number", placeholder: "0" },
    { key: "col_2", label: __("Amount (₹)"), type: "currency", placeholder: "0" },
  ];
});

// 4D Matrix (Multi-Instance) Configuration
const is4DMatrix = computed(() => {
  const code = (props.question.question_code || "").toLowerCase();
  // 4D is supported for turnover (multi-year), multiple enterprises, or when explicitly configured
  return code.includes("turnover") || props.question.enable_4d === true;
});

const matrixInstances = ref(["Year 1 (Current)", "Year 2 (Last Year)", "Year 3 (Prior Year)"]);
const activeInstance = ref("Year 1 (Current)");

// Shows an instance's table and puts focus on its button. The surveyor comes into the card there
// ([data-card-entry]), so they see which year they are filling before they type a number.
async function goToInstance(inst) {
  activeInstance.value = inst;
  await nextTick();
  const entry = cardEntry();
  entry?.focus({ preventScroll: true });
  revealInPage(entry);
}

// The years and Add Instance are one Tab stop. Left and Right go round them all, showing each year,
// and Down, or Enter on a year, goes into the table. On Add Instance, which has no inst, Enter and
// Space press the button.
function onInstanceKeydown(e, inst) {
  const stops = [...matrixInstances.value, undefined];
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (step) {
    e.preventDefault();
    const next = stops[(stops.indexOf(inst) + step + stops.length) % stops.length];
    if (next) return goToInstance(next);
    const add = cardRef.value?.querySelector("[data-add-instance]");
    add?.focus({ preventScroll: true });
    revealInPage(add);
  } else if (e.key === "ArrowDown" || (e.key === "Enter" && inst)) {
    e.preventDefault();
    if (inst) activeInstance.value = inst;
    moveTo(0, 0);
  }
}

function addCustomInstance() {
  const nextNum = matrixInstances.value.length + 1;
  const newInst = `Year ${nextNum}`;
  matrixInstances.value.push(newInst);
  goToInstance(newInst);
}

// State container: supports both flat 3D and nested 4D
const internalData = reactive({});

function initData() {
  const val = props.modelValue;
  if (val && typeof val === "object") {
    Object.assign(internalData, val);
  }
}
initData();

watch(
  () => props.modelValue,
  (val) => {
    if (val && typeof val === "object") {
      Object.assign(internalData, val);
    }
  },
  { deep: true }
);

const hasNumericColumns = computed(() => {
  return matrixColumns.value.some((c) => c.type === "number" || c.type === "currency");
});

function getColumnTotal(colKey) {
  let total = 0;
  for (const row of matrixRows.value) {
    const val = Number(getCellValue(row.id, colKey));
    if (!isNaN(val)) {
      total += val;
    }
  }
  return total;
}

// a select cell's choices in the surveyor's language; the answer keeps the choice as authored (#165)
function cellOptions(col) {
  return (col.options || []).map((option) =>
    option && typeof option === "object" ? { ...option, label: __(option.label ?? option.value) } : { label: __(option), value: option }
  );
}

// a cell's accessible name: its row and its column, which the table shows only as headers
// and the phone layout as a row title and an unlinked label (#19)
function cellLabel(row, col) {
  return `${row.label}, ${col.label}`;
}

function getCellKey(rowId, colKey) {
  if (is4DMatrix.value) {
    return `${activeInstance.value}__${rowId}__${colKey}`;
  }
  return `${rowId}__${colKey}`;
}

function getCellValue(rowId, colKey) {
  const key = getCellKey(rowId, colKey);
  return internalData[key] !== undefined ? internalData[key] : "";
}

function updateCellValue(rowId, colKey, value) {
  const key = getCellKey(rowId, colKey);
  internalData[key] = value;
  emitData();
}

function stepCellValue(rowId, colKey, delta) {
  const current = Number(getCellValue(rowId, colKey)) || 0;
  const next = Math.max(0, current + delta);
  updateCellValue(rowId, colKey, next);
}

// Typing never emits "answered": it fired on every keystroke once the grid counted as complete
// (isCompleted, one filled row) and moved the surveyor on mid-typing (#170). A typed grid moves on
// from Enter on its last cell (onCellKeydown) or Next.
function emitData() {
  emit("update:modelValue", { ...internalData });
}

// A choice picked in a cell is a tap that completes an answer when it fills the grid's last empty
// cell, so a grid of choices moves on as a choice question does. A phone's select has no Enter key.
function chooseCellValue(rowId, colKey, value) {
  updateCellValue(rowId, colKey, value);
  if (everyCellFilled()) emit("answered", { code: props.question.question_code, value: { ...internalData } });
}

function everyCellFilled() {
  const instances = is4DMatrix.value ? matrixInstances.value : [null];
  return instances.every((inst) =>
    matrixRows.value.every((row) =>
      matrixColumns.value.every((col) => isAnswered(internalData[inst ? `${inst}__${row.id}__${col.key}` : `${row.id}__${col.key}`])),
    ),
  );
}

// Completion Checkers
function isRowCompleted(rowId) {
  return matrixColumns.value.some((col) => {
    const val = getCellValue(rowId, col.key);
    return val !== "" && val !== undefined && val !== null;
  });
}

function isInstanceCompleted(inst) {
  return matrixRows.value.every((row) =>
    matrixColumns.value.some((col) => {
      const key = `${inst}__${row.id}__${col.key}`;
      return internalData[key] !== "" && internalData[key] !== undefined && internalData[key] !== null;
    })
  );
}

const filledRowsCount = computed(() => {
  return matrixRows.value.filter((row) => isRowCompleted(row.id)).length;
});

const isCompleted = computed(() => {
  return filledRowsCount.value > 0;
});

// Keyboard Matrix Navigation. The page scrolls to the cell only as far as it has to, so a cell
// never ends up under the card's sticky header or the section footer.
const revealInPage = useRevealInPage();
function moveTo(rIdx, cIdx) {
  const cell = cellAt(rIdx, cIdx);
  cell?.focus({ preventScroll: true });
  revealInPage(cell);
}

function onCellKeydown(e, rIdx, cIdx) {
  const numRows = matrixRows.value.length;
  const numCols = matrixColumns.value.length;

  if (e.key === "ArrowDown") {
    e.preventDefault();
    const nextRow = (rIdx + 1) % numRows;
    moveTo(nextRow, cIdx);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    const prevRow = (rIdx - 1 + numRows) % numRows;
    moveTo(prevRow, cIdx);
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (rIdx === numRows - 1 && cIdx === numCols - 1) {
      emit("next");
    } else {
      // Advance to next cell in matrix
      let nextC = cIdx + 1;
      let nextR = rIdx;
      if (nextC >= numCols) {
        nextC = 0;
        nextR = (rIdx + 1) % numRows;
      }
      moveTo(nextR, nextC);
    }
  } else if (matrixColumns.value[cIdx].type === "number" && stepOfKey(e)) {
    e.preventDefault();
    stepCellValue(matrixRows.value[rIdx].id, matrixColumns.value[cIdx].key, stepOfKey(e));
  }
}

function onFocusIn(e) {
  isFocused.value = true;
  const tag = e?.target?.tagName?.toLowerCase();
  if (tag === "input" || tag === "select") {
    isInputFocused.value = true;
  }
}

function onFocusOut(e) {
  if (!cardRef.value?.contains(e.relatedTarget)) {
    isFocused.value = false;
    isInputFocused.value = false;
  }
}

defineExpose({
  // the year in use, else the first cell, or the card when the matrix has none (focus() returns
  // nothing, so no `||`)
  focus: () => (cardEntry() || cellAt(0, 0) || cardRef.value)?.focus({ preventScroll: true }),
});
</script>
