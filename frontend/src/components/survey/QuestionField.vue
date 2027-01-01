<template>
  <FRangeSlider
    v-if="control.kind === 'range'"
    :id="inputId"
    :modelValue="modelValue"
    v-bind="control.range"
    :format="rangeFormat"
    :ariaLabel="label"
    :ariaRequired="required"
    :ariaDescribedby="descriptionId"
    @update:modelValue="update"
    @enter="onEnter"
  />

  <FRating
    v-else-if="control.kind === 'rating'"
    :id="inputId"
    :modelValue="Number(modelValue) || 0"
    :maxStars="question.rating_max || 5"
    :ariaLabel="label"
    :ariaRequired="required"
    @update:modelValue="update"
    @enter="onEnter"
  />

  <!-- a dependent question (Block under District) says what it waits on -->
  <p
    v-else-if="choicesWait"
    data-choices-wait
    :class="compact ? 'py-1 text-xs text-ink-gray-6' : 'flex items-start gap-2 rounded-6 border border-dashed border-outline-gray-2 bg-surface-gray-1 px-3 py-3 text-sm text-ink-gray-7'"
  >
    <Info v-if="!compact" class="mt-0.5 size-4 shrink-0 text-ink-gray-5" aria-hidden="true" />
    <span>{{ choicesWait }}</span>
  </p>

  <FCombobox
    v-else-if="control.kind === 'choice' && displayMode === 'combobox'"
    :modelValue="modelValue"
    :options="choices"
    :multiple="control.multiple"
    @update:modelValue="onListChoice"
    @enter="onEnter"
  />

  <!-- keyed: another question's choices start with an empty search and their own Tab stop -->
  <ChoiceField
    v-else-if="control.kind === 'choice' || control.kind === 'year'"
    :key="question.question_code"
    ref="choiceField"
    :options="choices"
    :modelValue="modelValue"
    :multiple="control.multiple"
    :pills="compact || control.kind === 'year'"
    :labelledby="labelledby"
    :required="required"
    :requiredId="'q_req_' + question.question_code"
    :descriptionId="descriptionId"
    :errorId="errorId"
    @update:modelValue="update"
    @answered="$emit('answered', $event)"
    @next="$emit('next')"
    @leave="$emit('leave')"
  />

  <div v-else-if="control.kind === 'location'" class="flex flex-col gap-2">
    <!-- frappe-ui's Alert is the live region (role="alert"); Retry GPS below asks again -->
    <Alert v-if="gpsAlert" theme="red" :title="gpsAlert.title" :description="gpsAlert.description" />
    <div role="status">
      <p v-if="hasFix" class="flex items-center gap-1.5 tint-green p-3 text-sm-semibold text-emerald-900 dark:text-emerald-200">
        <Check class="size-4 shrink-0" aria-hidden="true" />
        <span>{{ __('Location captured') }}: {{ formatFix(modelValue) }}</span>
      </p>
    </div>
    <!-- not :loading, which disables the button and drops the surveyor's focus -->
    <Button
      data-answer-button
      v-bind="primaryButtonProps"
      :size="size"
      :iconLeft="MapPin"
      :label="locationLabel"
      :aria-disabled="gpsLocating || undefined"
      @click="gpsLocating || $emit('capture-gps')"
    />
  </div>

  <PhotoField
    v-else-if="control.kind === 'photo'"
    :modelValue="modelValue"
    :label="label"
    :size="size"
    :describedby="errorId || descriptionId"
    @update:modelValue="update"
  />

  <SignatureField
    v-else-if="control.kind === 'signature'"
    :modelValue="modelValue"
    :label="label"
    :size="size"
    :inputState="inputState"
    @update:modelValue="update"
    @next="onEnter"
  />

  <!-- Money on a card of its own has amounts to add; in a row it is a box with the same ₹ -->
  <FCurrencyInput
    v-else-if="control.kind === 'currency' && !compact"
    :id="inputId"
    :modelValue="modelValue"
    :ariaLabel="label"
    :ariaDescribedby="descriptionId"
    @update:modelValue="update"
    @enter="onEnter"
    @esc="$emit('leave')"
  />
  <TextInput
    v-else-if="control.kind === 'currency'"
    v-bind="{ ...inputState, ...$attrs }"
    type="number"
    step="any"
    :modelValue="modelValue"
    @update:modelValue="update"
    enterkeyhint="next"
    :placeholder="placeholder || __('0')"
    :size="size"
    variant="outline"
    :class="['[&_input]:text-right', inputClass]"
  >
    <template #prefix><span class="text-ink-gray-6" aria-hidden="true">₹</span></template>
  </TextInput>

  <!-- A number in a row has − and +, which Left and Right press too: the box is the row's one Tab stop -->
  <div v-else-if="control.kind === 'number' && compact" class="flex shrink-0 items-center gap-1" @keydown="onStepKey">
    <Button variant="outline" :size="size" :icon="Minus" :label="`${__('Decrease')}: ${label}`" tabindex="-1" @click="step(-1)" />
    <TextInput
      v-bind="{ ...inputState, ...$attrs }"
      type="number"
      :step="numberStep"
      :modelValue="modelValue"
      @update:modelValue="update"
      enterkeyhint="next"
      :placeholder="placeholder || __('0')"
      :size="size"
      variant="outline"
      :class="['[&_input]:text-center', inputClass]"
    />
    <span v-if="unitText" :id="unitId" v-bind="surveyTextAttrs" class="text-ink-gray-6">{{ unitText }}</span>
    <Button variant="outline" :size="size" :icon="Plus" :label="`${__('Increase')}: ${label}`" tabindex="-1" @click="step(1)" />
  </div>

  <!-- Up and Down leave the number alone; the browser would change it -->
  <TextInput
    v-else-if="control.kind === 'number'"
    v-bind="{ ...inputState, ...$attrs }"
    type="number"
    :step="numberStep"
    :modelValue="modelValue"
    @update:modelValue="update"
    @keydown.enter="onEnter"
    @keydown.up.prevent
    @keydown.down.prevent
    enterkeyhint="next"
    :placeholder="placeholder || __('Enter value')"
    :size="size"
    variant="outline"
    :class="inputClass"
  >
    <template #suffix><span v-if="unitText" :id="unitId" v-bind="surveyTextAttrs" class="text-ink-gray-6">{{ unitText }}</span></template>
  </TextInput>

  <!-- Enter starts a new line here, so it does not move on -->
  <Textarea
    v-else-if="control.kind === 'longtext'"
    v-bind="{ ...inputState, ...$attrs }"
    :modelValue="String(modelValue ?? '')"
    @update:modelValue="update"
    :placeholder="placeholder || __('Enter value')"
    :rows="compact ? 2 : 4"
    :size="size"
    variant="outline"
    :class="inputClass"
  />

  <!-- a matrix column's list -->
  <Select
    v-else-if="control.kind === 'select'"
    v-bind="{ ...inputState, ...$attrs }"
    :options="options"
    :modelValue="modelValue"
    @update:modelValue="onListChoice"
    :placeholder="__('-- Select --')"
    variant="outline"
    :class="inputClass"
  />

  <!-- Text, a date or time, or a phone number (#22), which brings up the phone keypad; the section check,
       not each keystroke, says whether it is a 10-digit number -->
  <TextInput
    v-else
    v-bind="{ ...inputState, ...dateLimits(question), ...$attrs }"
    :type="{ phone: 'tel', date: 'date', time: 'time' }[control.kind] || 'text'"
    :inputmode="control.kind === 'phone' ? 'tel' : undefined"
    :modelValue="modelValue"
    @update:modelValue="update"
    @keydown.enter="onEnter"
    enterkeyhint="next"
    :placeholder="placeholder || (control.kind === 'phone' ? __('Enter 10-digit mobile number') : __('Enter value'))"
    :size="size"
    variant="outline"
    :class="inputClass"
  />
</template>

<script setup>
import { computed, ref, useId } from "vue";
import { Alert, Button, Select, Textarea, TextInput } from "frappe-ui";
import { Check, Info, MapPin, Minus, Plus } from "lucide-vue-next";
import { useTranslation } from "../../composables/useTranslation";
import FCombobox from "../common/FCombobox.vue";
import FCurrencyInput from "../common/FCurrencyInput.vue";
import FRangeSlider from "../common/FRangeSlider.vue";
import FRating from "../common/FRating.vue";
import ChoiceField from "./ChoiceField.vue";
import PhotoField from "./PhotoField.vue";
import SignatureField from "./SignatureField.vue";
import { primaryButtonProps } from "../../utils/brandButton";
import { choicesWaitMessage } from "../../utils/cascadingOptions";
import { dateLimits } from "../../utils/dateRules";
import { formatFix, isFix } from "../../utils/location";
import { stepOfKey } from "../../utils/numberStep";
import { controlOptions, keepStandingAlone } from "../../utils/questionControl";

// Every control a surveyor answers with, set up by `control`: on a card, or `compact` in a group's row
// and a matrix cell. What surrounds it (label, error, moving between rows) is the card's. Attributes,
// such as a cell's data-cell and its keys, go to the input.
defineOptions({ inheritAttrs: false });

const props = defineProps({
  // from questionControl(question) or columnControl(column)
  control: { type: Object, required: true },
  // a matrix cell has none: its column's `options` say what its list offers
  question: { type: Object, default: () => ({}) },
  options: { type: Array, default: () => [] },
  modelValue: { type: [String, Number, Boolean, Object, Array], default: "" },
  compact: { type: Boolean, default: false },
  // the accessible name, and the id of the element that shows it when there is one
  label: { type: String, required: true },
  labelledby: { type: String, default: undefined },
  inputId: { type: String, default: undefined },
  descriptionId: { type: String, default: undefined },
  // the shown error's id; its presence marks the answer invalid
  errorId: { type: String, default: undefined },
  placeholder: { type: String, default: "" },
  inputClass: { type: String, default: "w-full" },
  // "grid" or "combobox" for choices, "buttons" or "slider" for a range
  displayMode: { type: String, default: "grid" },
  rangeFormat: { type: String, default: "buttons" },
  // the answer to the question named by depends_on_field, and that question (#24)
  parentValue: { type: [String, Number, Boolean, Array], default: undefined },
  dependsOn: { type: Object, default: null },
  // { title, description } when the last location request failed (#27)
  gpsAlert: { type: Object, default: null },
  gpsLocating: { type: Boolean, default: false },
});

// answered: a choice that finishes the answer, never a keystroke. next: Enter. leave: Escape.
const emit = defineEmits(["update:modelValue", "answered", "next", "leave", "capture-gps"]);
const { __, surveyText, surveyTextAttrs, getQuestionLabel, getOptionLabel, getUnit } = useTranslation();

const size = computed(() => (props.compact ? "md" : "lg"));
const required = computed(() => Boolean(props.question.is_mandatory));
const numberStep = computed(() => (props.control.wholeNumber ? undefined : "any"));

// acres, km: shown in the box, and read with it
const unitId = useId();
const unitText = computed(() => props.control.kind === "number" && getUnit(props.control.unit, props.control.unitTranslations));

const inputState = computed(() => ({
  id: props.inputId,
  // a card's label names the box through its text, without the * and the number badge
  "aria-label": props.inputId || !props.labelledby ? props.label : undefined,
  "aria-labelledby": props.inputId ? undefined : props.labelledby,
  "aria-describedby": [props.descriptionId, unitText.value && unitId].filter(Boolean).join(" ") || undefined,
  "aria-invalid": Boolean(props.errorId),
  "aria-errormessage": props.errorId,
}));

const choices = computed(() => controlOptions({ __: surveyText, getOptionLabel }, props.control, props.question, props.parentValue));
const choicesWait = computed(
  () =>
    props.control.kind === "choice" &&
    choicesWaitMessage({ __, getQuestionLabel, getOptionLabel }, props.question, props.parentValue, props.dependsOn)
);

const hasFix = computed(() => isFix(props.modelValue));
const locationLabel = computed(() => {
  if (props.gpsLocating) return __("Capturing GPS...");
  return hasFix.value || props.gpsAlert ? __("Retry GPS") : __("Capture GPS");
});

function update(value) {
  emit("update:modelValue", keepStandingAlone(props.control.standsAlone, props.modelValue, value));
}

function onListChoice(value) {
  update(value);
  if (!props.control.multiple && value) emit("answered", value);
}

function onEnter(e) {
  // a matrix cell's Enter is the matrix's, which goes to the next cell
  if (props.compact) return;
  e?.preventDefault();
  e?.stopPropagation();
  emit("next");
}

function step(delta) {
  update(Math.max(0, (Number(props.modelValue) || 0) + delta));
}

function onStepKey(e) {
  const delta = stepOfKey(e);
  if (!delta) return;
  e.preventDefault();
  e.stopPropagation();
  step(delta);
}

const choiceField = ref(null);

defineExpose({
  focusSearch: () => choiceField.value?.focusSearch() ?? false,
  clearSearch: () => choiceField.value?.clearSearch(),
  typeahead: (e) => choiceField.value?.typeahead(e) ?? false,
});
</script>
