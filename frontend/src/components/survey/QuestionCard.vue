<template>
  <div
    ref="cardRef"
    data-question-card
    tabindex="-1"
    role="region"
    :aria-label="questionLabel"
    @click="onCardClick"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
    @keydown.esc="onCardEscape"
    @keydown="onCardKeydown"
    @touchstart="onTouchStart"
    @touchmove="onTouchMove"
    @touchend="onTouchEnd"
    @touchcancel="onTouchCancel"
    @contextmenu.prevent="openConfigModal"
    :class="questionCardClass({ notApplicable, error: problem, focused: isFocused, completed: isCompleted })"
  >
    <ParentGridCard :grid="parentQuestion" />

    <!-- Question Header -->
    <div class="mb-2 flex items-start justify-between gap-2">
      <div class="flex items-start gap-2.5 min-w-0 flex-1">
        <!-- Question Number Badge -->
        <span
          v-if="parsedQuestionMeta.number"
          class="question-number"
        >
          <span>{{ parsedQuestionMeta.number }}</span>
        </span>

        <label
          :id="'q_label_' + question.question_code"
          :for="'q_input_' + question.question_code"
          v-bind="surveyTextAttrs"
          class="question-title cursor-pointer"
        >
          {{ parsedQuestionMeta.text }}
          <span v-if="question.is_mandatory" class="text-rose-500 font-extrabold ml-0.5" aria-hidden="true">*</span>
        </label>
      </div>
    </div>

    <!-- Description / Subtitle -->
    <p
      v-if="questionDescription"
      :id="'q_desc_' + question.question_code"
      v-bind="surveyTextAttrs"
      class="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mb-3"
    >
      {{ questionDescription }}
    </p>

    <!-- Controls based on Field Type / Variant -->
    <div :class="['mt-2', notApplicable ? 'pointer-events-none opacity-60 select-none' : '']">
      <QuestionField
        ref="field"
        :control="control"
        :question="question"
        :modelValue="modelValue"
        :label="questionLabel"
        :labelledby="'q_label_' + question.question_code"
        :inputId="'q_input_' + question.question_code"
        :descriptionId="questionDescription ? 'q_desc_' + question.question_code : undefined"
        :errorId="problem ? 'q_err_' + question.question_code : undefined"
        :displayMode="effectiveMode"
        :rangeFormat="rangeFormat"
        :parentValue="parentValue"
        :dependsOn="dependsOn"
        :gpsAlert="gpsAlert"
        :gpsLocating="gpsLocating"
        @update:modelValue="$emit('update:modelValue', $event)"
        @answered="$emit('answered', { code: question.question_code, value: $event })"
        @next="$emit('next')"
        @leave="focusCard"
        @capture-gps="$emit('capture-gps')"
      />
    </div>

    <!-- Validation Error -->
    <p
      v-if="problem"
      :id="'q_err_' + question.question_code"
      role="alert"
      class="mt-2 text-xs-semibold text-rose-600"
    >
      {{ shownError }}
    </p>

    <!-- Card Footer: Status Badge (Right). While the surveyor types, the badge is hidden but keeps its
         room: a row that came on leaving the field pushed the next card down under the finger, and
         the tap that left the field was lost. -->
    <div v-if="cardStatus === 'not-applicable' || cardStatus === 'answered'" class="flex items-center justify-end mt-3 pt-2 border-t border-slate-100 dark:border-slate-700">
      <!-- Status Badge (Bottom-Right) -->
      <div class="min-h-[22px] flex items-center">
        <!-- Not Applicable Badge -->
        <Badge
          v-if="cardStatus === 'not-applicable'"
          :title="__('Skipped due to condition on another question')"
          v-bind="pillProps('gray')"
        >
          <template #prefix><Ban /></template>
          {{ __('Not Applicable') }}
        </Badge>

        <!-- Answered Badge -->
        <Badge v-else :class="{ invisible: isInputFocused }" v-bind="pillProps('green')">
          <template #prefix><Check /></template>
          {{ __('Answered') }}
        </Badge>
      </div>
    </div>

    <!-- frappe-ui Dialog: focus trap, focus return, scroll lock and topmost-only Escape -->
    <Dialog v-model:open="showConfigModal" :title="__('Question Settings')" size="md">
      <div class="space-y-4">
        <DialogDescription as="p" class="text-xs text-slate-500 dark:text-slate-400 truncate">
          {{ question.question_code }} · {{ question.is_mandatory ? __('Mandatory') : __('Optional') }}
        </DialogDescription>
        <!-- Question Title & Description -->
        <div>
          <h3 v-bind="surveyTextAttrs" class="text-base sm:text-lg sm:font-black font-black text-slate-900 dark:text-white leading-snug">
            {{ questionLabel }}
          </h3>
          <p
            v-if="questionDescription"
            class="mt-2 text-xs text-slate-600 dark:text-slate-400 inset-box p-3 leading-relaxed flex items-start gap-1.5"
          >
            <Info class="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
            <span v-bind="surveyTextAttrs">{{ questionDescription }}</span>
          </p>
        </div>

        <!-- Display Format Switcher (Choice Control) -->
        <div v-if="control.kind === 'choice' && !control.yesNo" class="inset-box p-3.5 space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div class="text-xs-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Smartphone class="w-3.5 h-3.5 text-slate-500" />
                <span :id="`q_cfg_${question.question_code}_display_style`">{{ __('Display Style') }}</span>
              </div>
              <div class="text-xs text-slate-500 dark:text-slate-400">
                {{ __('Choose how options appear on your screen') }}
              </div>
            </div>
            <Badge v-bind="pillProps('green')">
              {{ __('Default:') }} {{ templateDefaultModeLabel }}
            </Badge>
          </div>
          <TabButtons
            :aria-labelledby="`q_cfg_${question.question_code}_display_style`"
            :options="[
              { label: __('Button Grid'), value: 'grid', iconLeft: LayoutGrid },
              { label: __('Dropdown'), value: 'combobox', iconLeft: ChevronDown },
            ]"
            :modelValue="effectiveMode"
            @update:modelValue="setDisplayMode"
          />
        </div>

        <!-- Range Format Switcher (Buttons vs Slider) -->
        <div v-if="control.kind === 'range'" class="inset-box p-3.5 space-y-2">
          <div>
            <div class="text-xs-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Sliders class="w-3.5 h-3.5 text-slate-500" />
              <span :id="`q_cfg_${question.question_code}_range_format`">{{ __('Range Presentation') }}</span>
            </div>
            <div class="text-xs text-slate-500 dark:text-slate-400">
              {{ __('Choose between discrete button pills or draggable bar') }}
            </div>
          </div>
          <TabButtons
            :aria-labelledby="`q_cfg_${question.question_code}_range_format`"
            :options="[
              { label: __('Button Pills'), value: 'buttons', iconLeft: CircleDot },
              { label: __('Slider Bar'), value: 'slider', iconLeft: Sliders },
            ]"
            :modelValue="rangeFormat"
            @update:modelValue="setRangeFormat"
          />
        </div>

        <!-- Technical Question Specifications -->
        <div class="inset-box overflow-hidden divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
          <div class="flex items-center justify-between px-3.5 py-2.5">
            <span class="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="9" x2="15" y2="9"></line><line x1="9" y1="13" x2="15" y2="13"></line><line x1="9" y1="17" x2="13" y2="17"></line></svg>
              {{ __('Field Type') }}
            </span>
            <span class="font-bold text-slate-900 dark:text-white">
              {{ controlTypeLabel(__, control) }}
            </span>
          </div>
          <div v-if="optionCount" class="flex items-center justify-between px-3.5 py-2.5">
            <span class="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>
              {{ __('Options Count') }}
            </span>
            <span class="font-bold text-slate-900 dark:text-white">
              {{ optionCount }} {{ __('choices') }}
            </span>
          </div>
          <div v-if="validationRuleSummary" class="flex items-center justify-between px-3.5 py-2.5">
            <span class="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
              {{ __('Rules') }}
            </span>
            <span class="font-bold text-slate-900 dark:text-white">
              {{ validationRuleSummary }}
            </span>
          </div>
          <div v-if="dependencySummary" class="flex items-center justify-between px-3.5 py-2.5">
            <span class="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
              {{ __('Ask Only If') }}
            </span>
            <span class="font-bold text-amber-700 dark:text-amber-400 text-right max-w-[200px]">
              {{ dependencySummary }}
            </span>
          </div>
        </div>
      </div>

      <template #actions>
        <div class="w-full flex items-center justify-between">
          <span class="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-medium">
            <svg class="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" fill="currentColor" viewBox="0 0 20 20">
              <path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd"/>
            </svg>
            {{ __('Saved on your device') }}
          </span>
          <Button variant="solid" :label="__('Done')" @click="showConfigModal = false" />
        </div>
      </template>
    </Dialog>
  </div>
</template>

<script setup>
import { askedOnlyIf } from "../../utils/cascadingOptions";
import { refDebounced } from "@vueuse/core";
import { dateError } from "../../utils/dateRules";
import { limitsInWords, numberError } from "../../utils/numberRules";
import { ref, computed, onMounted, onUnmounted, nextTick } from "vue";
import { Badge, Button, Dialog, TabButtons } from "frappe-ui";
import { DialogDescription } from "reka-ui";
import { Check, Ban, Info, Smartphone, LayoutGrid, ChevronDown, Sliders, CircleDot } from "lucide-vue-next";
import { useTranslation } from "../../composables/useTranslation";
import { useCardEscape } from "../../composables/useCardEscape";
import { useRevealInPage } from "../../composables/useRevealInPage";
import ParentGridCard from "./ParentGridCard.vue";
import QuestionField from "./QuestionField.vue";
import { pillProps } from "../../utils/pill";
import { questionCardClass } from "../../utils/questionCard";
import { controlOptions, controlTypeLabel, displayModeForCount, questionControl, templateDisplayMode } from "../../utils/questionControl";
import { errorText } from "../../utils/requiredMessage";
import { splitQuestionNumber } from "../../utils/questionLayout";

const props = defineProps({
  question: {
    type: Object,
    required: true,
  },
  modelValue: {
    type: [String, Number, Boolean, Object, Array],
    default: "",
  },
  errorMessage: {
    type: String,
    default: "",
  },
  notApplicable: {
    type: Boolean,
    default: false,
  },
  // the answer to the question named by depends_on_field, which picks this question's choices (#24)
  parentValue: {
    type: [String, Number, Boolean, Array],
    default: undefined,
  },
  // the question whose answer decides whether this one is asked, from askedAfterQuestion
  askedAfter: {
    type: Object,
    default: null,
  },
  // the question named by depends_on_field (District for Block), from dependsOnQuestion
  dependsOn: {
    type: Object,
    default: null,
  },
  // { title, description } when the last location request failed (#27)
  gpsAlert: {
    type: Object,
    default: null,
  },
  // this question's location is being fetched
  gpsLocating: {
    type: Boolean,
    default: false,
  },
  // the grid this question sits under, from parentGrid (#140)
  parentQuestion: {
    type: Object,
    default: null,
  },
});

const emit = defineEmits(["update:modelValue", "capture-gps", "answered", "next"]);
const { __, surveyText, surveyTextAttrs, getQuestionLabel, getDescription, getOptionLabel } = useTranslation();

const cardRef = ref(null);
const onCardEscape = useCardEscape(cardRef);
const isFocused = ref(false);
const isInputFocused = ref(false);
const showConfigModal = ref(false);

const control = computed(() => questionControl(props.question));
const optionCount = computed(() => controlOptions({ __: surveyText, getOptionLabel }, control.value, props.question, props.parentValue).length);
const field = ref(null);

const isCompleted = computed(() => {
  const val = props.modelValue;
  if (val === undefined || val === null) return false;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "object") return Object.keys(val).length > 0;
  return String(val).trim() !== "";
});

let touchTimer = null;
let touchStartX = 0;
let touchStartY = 0;

const revealInPage = useRevealInPage();

function onCardClick() {
  if (!isFocused.value && cardRef.value) {
    revealInPage(cardRef.value, "start");
  }
}

function onFocusIn(e) {
  const fromOutside = !cardRef.value?.contains(e.relatedTarget);
  isFocused.value = true;
  const tag = e?.target?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea" || e?.target?.isContentEditable) {
    isInputFocused.value = true;
  }

  if (fromOutside) {
    revealInPage(cardRef.value, "start");
  } else {
    revealInPage(e.target);
  }
}

function onFocusOut(e) {
  const currentTag = e?.target?.tagName?.toLowerCase();
  if (currentTag === "input" || currentTag === "textarea" || e?.target?.isContentEditable) {
    isInputFocused.value = false;
  }
  if (!cardRef.value?.contains(e.relatedTarget)) {
    isFocused.value = false;
    isInputFocused.value = false;
    field.value?.clearSearch();
  }
}

function focusCard() {
  cardRef.value?.focus();
}

function onTouchStart(e) {
  if (e.touches && e.touches.length === 1) {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }
  touchTimer = setTimeout(() => openConfigModal(), 600);
}

function onTouchMove(e) {
  if (!e.touches || e.touches.length !== 1) return;
  const dx = Math.abs(e.touches[0].clientX - touchStartX);
  const dy = Math.abs(e.touches[0].clientY - touchStartY);
  if (dx > 10 || dy > 10) {
    if (touchTimer) clearTimeout(touchTimer);
  }
}

function onTouchEnd() {
  if (touchTimer) clearTimeout(touchTimer);
}

function onTouchCancel() {
  if (touchTimer) clearTimeout(touchTimer);
}

function openConfigModal() {
  if (typeof navigator !== "undefined" && navigator.vibrate) {
    navigator.vibrate(50);
  }
  showConfigModal.value = true;
}

function onCardKeydown(e) {
  const tag = (e.target?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea") return;
  if (document.activeElement === cardRef.value && (e.key === "c" || e.key === "C")) {
    e.preventDefault();
    openConfigModal();
    return;
  }
  field.value?.typeahead(e);
}

const validationRuleSummary = computed(() => limitsInWords(props.question, __));

const dependencySummary = computed(() => askedOnlyIf({ getQuestionLabel, getOptionLabel }, props.question, props.askedAfter));

const questionLabel = computed(() => getQuestionLabel(props.question));

const parsedQuestionMeta = computed(() => splitQuestionNumber(questionLabel.value));

const questionDescription = computed(() => getDescription(props.question));

// How this question's choices or range are drawn: chosen in Question Settings and kept on this device,
// else as the template asks
const settingKey = (setting) => `omniquery_${setting}_${props.question.question_code || props.question.name}`;
const savedSetting = (setting) => (typeof localStorage === "undefined" ? null : localStorage.getItem(settingKey(setting)));

function saveSetting(setting, value) {
  if (typeof localStorage !== "undefined") localStorage.setItem(settingKey(setting), value);
}

const localRangeFormat = ref(null);
const rangeFormat = computed(() => {
  const variant = (props.question.control_variant || "").toLowerCase();
  return localRangeFormat.value || savedSetting("range_format") || (["slider", "range"].includes(variant) ? "slider" : "buttons");
});

function setRangeFormat(format) {
  localRangeFormat.value = format;
  saveSetting("range_format", format);
}

const localMode = ref(null);
const effectiveMode = computed(() => {
  if (control.value.yesNo) return "grid";
  return localMode.value || savedSetting("mode") || templateDisplayMode(props.question) || displayModeForCount(optionCount.value);
});

function setDisplayMode(mode) {
  localMode.value = mode;
  saveSetting("mode", mode);
}

const templateDefaultModeLabel = computed(() => {
  const mode = templateDisplayMode(props.question, { byType: true }) || displayModeForCount(optionCount.value);
  const type = props.question.field_type || "";
  const source = props.question.control_variant || (type.includes("Dropdown") ? "Dropdown" : type.includes("Radio") ? "Radio" : "Auto");
  return `${mode === "combobox" ? __("Dropdown") : __("Button Grid")} (${source})`;
});

function onGlobalChoiceMode(e) {
  if (e && e.detail) {
    localMode.value = e.detail;
  }
}


// A number or date outside its limits says so while the person is still there to ask again, not only at
// Next or Submit. It waits for a pause in the typing: "3" is on its way to 30, and a message that came
// with the tap on the next question would push that question from under the finger.
const outsideLimits = computed(() =>
  props.notApplicable ? "" : dateError(props.question, props.modelValue, __) || numberError(props.question, props.modelValue, __),
);
const settledOutsideLimits = refDebounced(outsideLimits, 600);
const problem = computed(() => props.errorMessage || (outsideLimits.value && settledOutsideLimits.value));

// a required question left empty says what to do: "Choose District", "Enter Entrepreneur Name"
const shownError = computed(() => errorText(__, problem.value, control.value.action, parsedQuestionMeta.value.text));

// one state at a time (#23): an error wins over Answered, so a wrong phone number is not "Answered"
const cardStatus = computed(() => {
  if (props.notApplicable) return "not-applicable";
  if (props.errorMessage || outsideLimits.value) return "invalid";
  return isCompleted.value ? "answered" : "empty";
});

onMounted(() => {
  window.addEventListener("omniquery:choicemode", onGlobalChoiceMode);
});

onUnmounted(() => {
  if (showConfigModal.value && typeof document !== "undefined") {
    document.body.style.overflow = "";
  }
  window.removeEventListener("omniquery:choicemode", onGlobalChoiceMode);
});

function focusPrimaryInput() {
  nextTick(() => {
    if (!cardRef.value) return;
    // 0. Quick search bar at top of options
    if (field.value?.focusSearch()) return;
    // 1. Standard text / number / date input or textarea (exclude quick search inputs)
    const input = cardRef.value.querySelector("input:not([type=hidden]):not([disabled]):not([data-search-input]), textarea:not([disabled])");
    if (input) {
      input.focus({ preventScroll: true });
      return;
    }
    // 2. Combobox trigger button: [role="combobox"] (Multi-select or single-select combobox dropdown)
    const comboboxBtn = cardRef.value.querySelector("button[role=combobox]:not([disabled])");
    if (comboboxBtn) {
      comboboxBtn.focus({ preventScroll: true });
      return;
    }
    // 3. Option buttons grid: focus selected option button or first option button
    const checkedOptionBtn = cardRef.value.querySelector("button[role=radio][aria-checked=true], button[role=checkbox][aria-checked=true]");
    if (checkedOptionBtn) {
      checkedOptionBtn.focus({ preventScroll: true });
      return;
    }
    const firstOptionBtn = cardRef.value.querySelector("button[role=radio], button[role=checkbox]");
    if (firstOptionBtn) {
      firstOptionBtn.focus({ preventScroll: true });
      return;
    }
    // 4. Any interactive button inside control area
    const anyBtn = cardRef.value.querySelector("button:not([disabled])");
    if (anyBtn) {
      anyBtn.focus({ preventScroll: true });
      return;
    }
    cardRef.value.focus({ preventScroll: true });
  });
}

defineExpose({
  focus: focusPrimaryInput,
});
</script>