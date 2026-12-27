<template>
  <div
    ref="cardRef"
    :id="'qc_' + group.group_code"
    data-question-card
    tabindex="-1"
    role="region"
    :aria-label="group.title"
    :style="{ '--card-header-height': `${cardHeaderHeight}px` }"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
    :class="questionCardClass({ error: hasGroupError, focused: isFocused, completed: isGroupCompleted })"
  >
    <!-- Group Header (Pinned / Sticky during scroll so user always knows the main question) -->
    <div ref="cardHeader" data-card-header class="question-card-header sticky top-[var(--app-header-height)] z-20">
      <div class="flex items-start gap-2.5 min-w-0 flex-1">
        <!-- Question Number / Group Badge -->
        <span
          v-if="parsedGroupMeta.number"
          class="question-number"
        >
          <span>{{ parsedGroupMeta.number }}</span>
        </span>

        <div>
          <h3 class="question-title">
            {{ parsedGroupMeta.text }}
          </h3>
          <p v-if="group.description" class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {{ __(group.description) }}
          </p>
        </div>
      </div>

      <!-- Item Counter Pill -->
      <Badge v-bind="pillProps('gray')" class="shrink-0">
        {{ answeredCount }} / {{ group.questions.length }} {{ __('filled') }}
      </Badge>
    </div>

    <!-- Unified Table / Grid Layout -->
    <div class="inset-box overflow-hidden divide-y divide-slate-200 dark:divide-slate-700/70">
      <div
        v-for="q in group.questions"
        :key="q.question_code"
        :id="'qc_' + q.question_code"
        :data-subquestion-code="q.question_code"
        class="p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition border-l-4"
        :class="[
          focusedQuestionCode === q.question_code
            ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-l-emerald-600'
            : 'border-l-transparent hover:bg-white dark:hover:bg-slate-800'
        ]"
      >
        <!-- Sub-Question Label -->
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span
              v-if="getSubLetter(q)"
              :class="[
                'w-5 h-5 rounded-5 text-[11px] font-mono font-bold flex items-center justify-center shrink-0 transition',
                focusedQuestionCode === q.question_code
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
              ]"
            >
              {{ getSubLetter(q) }}
            </span>
            <label
              :id="'sub_label_' + q.question_code"
              class="text-xs-semibold sm:text-sm-semibold text-slate-800 dark:text-slate-200 leading-snug"
            >
              {{ getCleanSubLabel(q) }}
              <span v-if="q.is_mandatory" class="text-rose-500 font-bold" aria-hidden="true">*</span>
            </label>
          </div>
          <p v-if="validationErrors[q.question_code]" :id="'sub_err_' + q.question_code" class="text-[11px] text-rose-600 font-semibold mt-1">
            {{ subError(q) }}
          </p>
        </div>

        <!-- Sub-Question Input Control -->
        <div class="shrink-0 w-full sm:w-auto">
          <!-- Choice Radio/Percent Pills (Clean wrap, ZERO horizontal scroll, Roving Tabindex: 1 tab stop per row) -->
          <!-- a dependent question (Block under District) says what it waits on -->
          <p v-if="isChoiceQuestion(q) && choicesWait(q)" data-choices-wait class="py-1 text-xs text-ink-gray-6">
            {{ choicesWait(q) }}
          </p>
          <div
            v-else-if="isChoiceQuestion(q)"
            role="radiogroup"
            :aria-labelledby="'sub_label_' + q.question_code"
            v-bind="choiceGroupState({ required: q.is_mandatory, errorId: validationErrors[q.question_code] ? 'sub_err_' + q.question_code : undefined })"
            class="flex flex-wrap items-center gap-1.5 py-1"
          >
            <Button
              v-for="(opt, optIdx) in getQuestionOptions(q)"
              :key="opt.value"
              :ref="(el) => setOptionRef(q.question_code, optIdx, el)"
              v-bind="choiceButtonProps(responses[q.question_code] === opt.value)"
              size="md"
              role="radio"
              :aria-checked="responses[q.question_code] === opt.value"
              :tabindex="getChoiceTabindex(q, opt.value, optIdx)"
              @keydown="onChoiceKeydown($event, q, optIdx, getQuestionOptions(q))"
              @click="onUpdateValue(q.question_code, opt.value)"
            >
              {{ getOptionLabel(opt) }}
            </Button>
          </div>

          <!-- Numeric Stepper / Input -->
          <div
            v-else-if="isNumericQuestion(q)"
            class="flex items-center gap-1.5 justify-end"
          >
            <Button
              variant="outline"
              size="md"
              :icon="Minus"
              :label="__('Decrease')"
              @click="stepNumber(q.question_code, -1)"
            />
            <TextInput
              type="number"
              :modelValue="responses[q.question_code]"
              @update:modelValue="(val) => onUpdateValue(q.question_code, val)"
              :placeholder="__('0')"
              size="md"
              variant="outline"
              class="w-20 sm:w-24 [&_input]:text-center"
            />
            <Button
              variant="outline"
              size="md"
              :icon="Plus"
              :label="__('Increase')"
              @click="stepNumber(q.question_code, 1)"
            />
          </div>

          <!-- Default Text Box; a Phone question brings up the phone keypad (#22) -->
          <div v-else>
            <TextInput
              :type="isPhoneQuestion(q) ? 'tel' : 'text'"
              :inputmode="isPhoneQuestion(q) ? 'tel' : undefined"
              :aria-labelledby="'sub_label_' + q.question_code"
              :aria-invalid="Boolean(validationErrors[q.question_code])"
              :aria-errormessage="validationErrors[q.question_code] ? 'sub_err_' + q.question_code : undefined"
              :modelValue="responses[q.question_code]"
              @update:modelValue="(val) => onUpdateValue(q.question_code, val)"
              :placeholder="isPhoneQuestion(q) ? __('Enter 10-digit mobile number') : __('Enter value')"
              size="md"
              variant="outline"
              class="w-full sm:w-44"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- Card Footer: Left = Type (Table), Right = Status Badge -->
    <div class="flex items-center justify-between mt-3 pt-2 border-t border-slate-100 dark:border-slate-700">
      <!-- Input Type Badge (Bottom-Left) -->
      <Badge v-bind="pillProps('gray')" class="shrink-0">
        {{ __('Table') }}
      </Badge>

      <!-- Bottom-Right Status Badge -->
      <div class="min-h-[22px] flex items-center">
        <!-- Not Applicable Badge -->
        <Badge v-if="notApplicable" v-bind="pillProps('gray')">
          <template #prefix><Ban /></template>
          {{ __('Not Applicable') }}
        </Badge>
        <Badge v-else-if="isGroupCompleted && !isInputFocused" v-bind="pillProps('green')">
          <template #prefix><Check /></template>
          {{ __('All items filled') }}
        </Badge>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, useTemplateRef } from "vue";
import { unrefElement, useElementSize } from "@vueuse/core";
import { Badge, Button, TextInput } from "frappe-ui";
import { Check, Ban, Minus, Plus } from "lucide-vue-next";
import { choiceButtonProps } from "../../utils/choiceButton";
import { pillProps } from "../../utils/pill";
import { questionCardClass } from "../../utils/questionCard";
import { useTranslation } from "../../composables/useTranslation";
import { useRevealInPage } from "../../composables/useRevealInPage";
import { choiceOptions, choicesWaitMessage, dependsOnQuestion, hasOptions, parentAnswer } from "../../utils/cascadingOptions";
import { choiceGroupState } from "../../utils/choiceGroup";
import { isAnswered } from "../../utils/responsePayload";
import { isPhoneQuestion } from "../../utils/phone";
import { errorText } from "../../utils/requiredMessage";
import { splitQuestionNumber } from "../../utils/questionLayout";

const props = defineProps({
  group: {
    type: Object,
    required: true,
  },
  responses: {
    type: Object,
    required: true,
  },
  validationErrors: {
    type: Object,
    default: () => ({}),
  },
  notApplicable: {
    type: Boolean,
    default: false,
  },
  // the template's questions by code, so a dependent question names the question it waits on
  questionsByCode: {
    type: Map,
    default: () => new Map(),
  },
});

const emit = defineEmits(["update-response", "answered"]);
const { __, getOptionLabel, getQuestionLabel } = useTranslation();

const answeredCount = computed(() => props.group.questions.filter((q) => isAnswered(props.responses[q.question_code])).length);
const isGroupCompleted = computed(() => props.group.questions.every((q) => isAnswered(props.responses[q.question_code])));

// the group's title, which layoutQuestions gives in the surveyor's language, and its number
const parsedGroupMeta = computed(() => {
  const full = props.group.title || "";
  const own = splitQuestionNumber(full);
  if (own.number) return own;
  const num = props.group.number;
  return { number: num && String(num).toUpperCase() !== "TABLE" ? num : null, text: full };
});

const hasGroupError = computed(() => {
  return props.group.questions.some((q) => Boolean(props.validationErrors[q.question_code]));
});

function getSubLetter(q) {
  const label = q.label_en || q.label || "";
  const match = label.match(/^(Q\d+)?([a-z])\.\s*/i);
  return match ? match[2].toLowerCase() : null;
}

// a sub-question's error; an empty required one says what to do, as a single card does (#23)
function subError(q) {
  const action = isPhoneQuestion(q) ? "phone" : isChoiceQuestion(q) ? "choose" : "enter";
  return errorText(__, props.validationErrors[q.question_code], action, getCleanSubLabel(q));
}

// a sub-question's label in the surveyor's language, without its letter, which the badge shows
function getCleanSubLabel(q) {
  return splitQuestionNumber(getQuestionLabel(q)).text;
}

function isNumericQuestion(q) {
  const type = (q.field_type || "").toLowerCase();
  return type === "integer" || type === "int" || type === "float" || type === "number";
}

function isChoiceQuestion(q) {
  const type = (q.field_type || "").toLowerCase();
  return (type.includes("choice") || type.includes("radio") || type.includes("select")) && hasOptions(q.options);
}

// a dependent question (Block under District) offers only the parent answer's choices (#24)
function getQuestionOptions(q) {
  return choiceOptions(q, parentAnswer(q, props.responses));
}

// what a dependent question with nothing to offer says in place of its choices, "" when it has some
function choicesWait(q) {
  const parent = dependsOnQuestion(q, props.questionsByCode);
  return choicesWaitMessage({ __, getQuestionLabel, getOptionLabel }, q, parentAnswer(q, props.responses), parent);
}

// frappe-ui Buttons, not their elements: unrefElement() reads the element where it is used
const optionRefsMap = ref({});
const optionButton = (qCode, idx) => unrefElement(optionRefsMap.value[qCode]?.[idx]);

function setOptionRef(qCode, optIdx, el) {
  if (!optionRefsMap.value[qCode]) {
    optionRefsMap.value[qCode] = [];
  }
  if (el) {
    optionRefsMap.value[qCode][optIdx] = el;
  }
}

function getChoiceTabindex(q, optValue, optIdx) {
  const currentVal = props.responses[q.question_code];
  const options = getQuestionOptions(q);
  const selectedIdx = options.findIndex((o) => o.value === currentVal);
  if (selectedIdx === -1) {
    return optIdx === 0 ? 0 : -1;
  }
  return optIdx === selectedIdx ? 0 : -1;
}

function onChoiceKeydown(e, q, optIdx, options) {
  if (e.key === "ArrowRight") {
    e.preventDefault();
    e.stopPropagation();
    const nextIdx = (optIdx + 1) % options.length;
    const nextOpt = options[nextIdx];
    optionButton(q.question_code, nextIdx)?.focus({ preventScroll: true });
    onUpdateValue(q.question_code, nextOpt.value);
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    e.stopPropagation();
    const prevIdx = (optIdx - 1 + options.length) % options.length;
    const prevOpt = options[prevIdx];
    optionButton(q.question_code, prevIdx)?.focus({ preventScroll: true });
    onUpdateValue(q.question_code, prevOpt.value);
  } else if (["ArrowDown", "ArrowUp"].includes(e.key)) {
    const qList = props.group.questions || [];
    const curQIdx = qList.findIndex((item) => item.question_code === q.question_code);
    if (curQIdx !== -1) {
      const nextQIdx = e.key === "ArrowDown" ? curQIdx + 1 : curQIdx - 1;
      if (nextQIdx >= 0 && nextQIdx < qList.length) {
        e.preventDefault();
        e.stopPropagation();
        const nextQ = qList[nextQIdx];
        focusedQuestionCode.value = nextQ.question_code;
        // Focus selected or first option in target row
        const targetOpts = getQuestionOptions(nextQ);
        const selIdx = targetOpts.findIndex((o) => o.value === props.responses[nextQ.question_code]);
        const focusIdx = selIdx >= 0 ? selIdx : 0;
        const targetBtn = optionButton(nextQ.question_code, focusIdx);
        if (targetBtn) {
          targetBtn.focus({ preventScroll: true });
          revealInPage(targetBtn);
        }
      }
    }
  } else if (e.key === " " || e.key === "Enter") {
    e.preventDefault();
    e.stopPropagation();
    onUpdateValue(q.question_code, options[optIdx].value);
  }
}

function onUpdateValue(code, val) {
  emit("update-response", { code, value: val });
  emit("answered", { code, value: val });
}

function stepNumber(code, delta) {
  const current = Number(props.responses[code]) || 0;
  const nextVal = Math.max(0, current + delta);
  onUpdateValue(code, nextVal);
}

const cardRef = ref(null);
const isFocused = ref(false);
const focusedQuestionCode = ref(null);
const isInputFocused = ref(false);

// The sticky header's height, as the rows' scroll margin (main.css), so a row scrolled to lands below it
const { height: cardHeaderHeight } = useElementSize(useTemplateRef("cardHeader"), undefined, { box: "border-box" });
const revealInPage = useRevealInPage();

function onFocusIn(e) {
  const fromOutside = !cardRef.value?.contains(e.relatedTarget);
  isFocused.value = true;
  const tag = e?.target?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea") {
    isInputFocused.value = true;
  }
  const rowEl = e?.target?.closest?.("[data-subquestion-code]");
  if (rowEl) {
    focusedQuestionCode.value = rowEl.getAttribute("data-subquestion-code");
  }

  if (fromOutside) {
    revealInPage(cardRef.value, "start");
  } else {
    revealInPage(e.target);
  }
}

function onFocusOut(e) {
  const currentTarget = e?.currentTarget;
  if (!currentTarget?.contains(e?.relatedTarget)) {
    isFocused.value = false;
    focusedQuestionCode.value = null;
  }
  const tag = e?.target?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea") {
    isInputFocused.value = false;
  }
}
</script>
