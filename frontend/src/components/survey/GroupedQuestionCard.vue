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
          <h3 v-bind="surveyTextAttrs" class="question-title">
            {{ parsedGroupMeta.text }}
          </h3>
          <p v-if="group.description" v-bind="surveyTextAttrs" class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {{ surveyText(group.description) }}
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
      <!-- the control sits beside the label while both fit, and goes below it when they don't -->
      <div
        v-for="q in group.questions"
        :key="q.question_code"
        :id="'qc_' + q.question_code"
        :data-subquestion-code="q.question_code"
        @keydown.capture="onRowKeydown($event, q)"
        class="p-3 sm:p-3.5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 transition border-l-4"
        :class="[
          focusedQuestionCode === q.question_code
            ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-l-emerald-600'
            : '!border-l-transparent hover:bg-white dark:hover:bg-slate-800'
        ]"
      >
        <!-- Sub-Question Label -->
        <div class="flex-1 min-w-0 sm:basis-56">
          <div class="flex items-baseline gap-1.5">
            <span
              v-if="getSubLetter(q)"
              :class="[
                'w-5 h-5 rounded-5 text-xs font-mono font-bold flex items-center justify-center shrink-0 transition',
                focusedQuestionCode === q.question_code
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
              ]"
            >
              {{ getSubLetter(q) }}
            </span>
            <label
              :id="'sub_label_' + q.question_code"
              v-bind="surveyTextAttrs"
              class="min-w-0 break-words text-xs-semibold sm:text-sm-semibold text-slate-800 dark:text-slate-200 leading-snug"
            >
              {{ getCleanSubLabel(q) }}
              <span v-if="q.is_mandatory" class="text-rose-500 font-bold" aria-hidden="true">*</span>
            </label>
          </div>
          <p v-if="validationErrors[q.question_code]" :id="'sub_err_' + q.question_code" class="text-xs text-rose-600 dark:text-rose-400 font-semibold mt-1">
            {{ subError(q) }}
          </p>
        </div>

        <div class="shrink-0 w-full sm:w-auto sm:max-w-full" :class="controls[q.question_code].kind === 'number' && 'flex justify-end'">
          <QuestionField
            compact
            :control="controls[q.question_code]"
            :question="q"
            :modelValue="responses[q.question_code]"
            :label="getCleanSubLabel(q)"
            :labelledby="'sub_label_' + q.question_code"
            :errorId="validationErrors[q.question_code] ? 'sub_err_' + q.question_code : undefined"
            :inputClass="controls[q.question_code].kind === 'number' ? 'w-20 sm:w-24' : 'w-full sm:w-44'"
            :parentValue="parentAnswer(q, responses)"
            :dependsOn="dependsOnQuestion(q, questionsByCode)"
            v-bind="locationProps(q.question_code)"
            @update:modelValue="$emit('update-response', { code: q.question_code, value: $event })"
            @answered="$emit('answered', { code: q.question_code, value: $event })"
            @capture-gps="$emit('capture-gps', q.question_code)"
          />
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
import { useElementSize } from "@vueuse/core";
import { Badge } from "frappe-ui";
import { Check, Ban } from "lucide-vue-next";
import QuestionField from "./QuestionField.vue";
import { pillProps } from "../../utils/pill";
import { questionCardClass } from "../../utils/questionCard";
import { useTranslation } from "../../composables/useTranslation";
import { useRevealInPage } from "../../composables/useRevealInPage";
import { dependsOnQuestion, parentAnswer } from "../../utils/cascadingOptions";
import { isAnswered } from "../../utils/responsePayload";
import { questionControl } from "../../utils/questionControl";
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
  // a location row's { gpsAlert, gpsLocating }, by its code
  locationProps: {
    type: Function,
    default: () => ({}),
  },
});

const emit = defineEmits(["update-response", "answered", "next", "capture-gps"]);
const { __, surveyText, surveyTextAttrs, getQuestionLabel } = useTranslation();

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
  return errorText(__, props.validationErrors[q.question_code], controls.value[q.question_code].action, getCleanSubLabel(q));
}

// a sub-question's label in the surveyor's language, without its letter, which the badge shows
function getCleanSubLabel(q) {
  return splitQuestionNumber(getQuestionLabel(q)).text;
}

const controls = computed(() => Object.fromEntries(props.group.questions.map((q) => [q.question_code, questionControl(q)])));

// Up and Down move between the rows, whatever each row asks for, and Enter moves on: to the next row,
// then the next question (goToNextQuestion). Taken on the way in (capture), before the row's control
// acts on the key itself. A long answer needs all three for its own lines, and Enter presses the
// location button.
function onRowKeydown(e, q) {
  const { kind } = controls.value[q.question_code];
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (kind === "longtext" || (!step && (e.key !== "Enter" || kind === "location"))) return;
  e.preventDefault();
  e.stopPropagation();
  if (step) moveToRow(props.group.questions.indexOf(q), step);
  else emit("next", q);
}

// to the row's one Tab stop, past a row that has none yet (a Block still waiting on its District)
function moveToRow(from, step) {
  for (let i = from + step; props.group.questions[i]; i += step) {
    const row = document.getElementById("qc_" + props.group.questions[i].question_code);
    const control = row?.querySelector("input, textarea, [role=slider], button:not([tabindex='-1'])");
    if (!control) continue;
    control.focus({ preventScroll: true });
    revealInPage(control);
    return;
  }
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
