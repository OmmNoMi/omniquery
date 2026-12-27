<template>
  <div class="flex flex-col gap-2">
    <!-- 1. Auto Suggestion Chips (tabindex="-1", navigated via Left/Right Arrows). Space or a tap
         adds the amount; Enter goes to the box, and Enter there to the next question -->
    <div
      role="toolbar"
      :aria-label="__('Quick Amount Increments')"
      class="flex flex-wrap items-center gap-1.5 pb-0.5"
    >
      <Button
        v-for="(increment, idx) in increments"
        :key="increment"
        :ref="(el) => { if (el) chipRefs[idx] = el; }"
        tabindex="-1"
        :label="__('Add') + ' ₹' + increment.toLocaleString()"
        :aria-label="__('Add') + ' ₹' + increment.toLocaleString()"
        @keydown="handleChipKeydown($event, idx)"
        @click="addAmount(increment, idx)"
        v-bind="softButtonProps"
        size="md"
      >
        +₹{{ increment.toLocaleString() }}
      </Button>

      <Button
        v-if="Number(modelValue) > 0"
        :ref="(el) => { if (el) clearChipRef = el; }"
        tabindex="-1"
        @keydown="handleClearKeydown"
        @click="reset"
        variant="outline"
        size="md"
      >
        {{ __('Clear') }}
      </Button>
    </div>

    <!-- 2. Main Input Field Below Suggestion Chips (Primary Tab Stop) -->
    <TextInput
      ref="inputRef"
      :id="id"
      type="number"
      inputmode="decimal"
      size="lg"
      variant="outline"
      :modelValue="modelValue"
      :aria-label="ariaLabel || __('Amount in Indian Rupees')"
      :aria-describedby="ariaDescribedby"
      @update:modelValue="onTextInput"
      @keydown="onInputKeydown"
      @keydown.up.prevent
      @keydown.down.prevent
      @keydown.enter="$emit('enter')"
      enterkeyhint="next"
      @keydown.esc.stop="$emit('esc')"
      :placeholder="__('Enter amount...')"
    >
      <template #prefix><span class="font-semibold text-ink-gray-6" aria-hidden="true">₹</span></template>
    </TextInput>
  </div>
</template>

<script setup>
import { ref } from "vue";
import { unrefElement } from "@vueuse/core";
import { Button, TextInput } from "frappe-ui";
import { softButtonProps } from "../../utils/brandButton";
import { useTranslation } from "../../composables/useTranslation";

const props = defineProps({
  modelValue: {
    type: [Number, String],
    default: "",
  },
  id: {
    type: String,
    default: undefined,
  },
  ariaLabel: {
    type: String,
    default: "",
  },
  ariaDescribedby: {
    type: String,
    default: undefined,
  },
  increments: {
    type: Array,
    default: () => [100, 500, 1000, 5000],
  },
});

const emit = defineEmits(["update:modelValue", "enter", "esc"]);
const { __ } = useTranslation();

// frappe-ui Buttons, not their elements: unrefElement() reads the element where it is used
const chipRefs = ref([]);
const clearChipRef = ref(null);
const inputRef = ref(null);
const activeChipIndex = ref(0);

function getAllChipButtons() {
  const list = [];
  for (let i = 0; i < props.increments.length; i++) {
    const chip = unrefElement(chipRefs.value[i]);
    if (chip) list.push(chip);
  }
  const clear = unrefElement(clearChipRef.value);
  if (clear && Number(props.modelValue) > 0) list.push(clear);
  return list;
}

function onTextInput(val) {
  emit("update:modelValue", val);
}

function focusInput() {
  inputRef.value?.focus({ preventScroll: true });
}

function handleChipKeydown(e, idx) {
  const all = getAllChipButtons();
  if (all.length === 0) return;

  if (e.key === "ArrowRight") {
    e.preventDefault();
    e.stopPropagation();
    const nextIdx = (idx + 1) % all.length;
    activeChipIndex.value = Math.min(nextIdx, props.increments.length - 1);
    all[nextIdx]?.focus({ preventScroll: true });
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    e.stopPropagation();
    const prevIdx = (idx - 1 + all.length) % all.length;
    activeChipIndex.value = Math.min(prevIdx, props.increments.length - 1);
    all[prevIdx]?.focus({ preventScroll: true });
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    e.stopPropagation();
    focusInput();
  } else if (e.key === "Enter") {
    e.preventDefault();
    e.stopPropagation();
    focusInput();
  } else if (e.key === " ") {
    e.preventDefault();
    e.stopPropagation();
    addAmount(props.increments[idx], idx);
  }
}

function handleClearKeydown(e) {
  const all = getAllChipButtons();
  const clearIdx = all.length - 1;

  if (e.key === "ArrowRight") {
    e.preventDefault();
    e.stopPropagation();
    all[0]?.focus({ preventScroll: true });
    activeChipIndex.value = 0;
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    e.stopPropagation();
    const prevIdx = (clearIdx - 1 + all.length) % all.length;
    all[prevIdx]?.focus({ preventScroll: true });
    activeChipIndex.value = Math.min(prevIdx, props.increments.length - 1);
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    e.stopPropagation();
    focusInput();
  } else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    e.stopPropagation();
    reset();
  }
}

function onInputKeydown(e) {
  const all = getAllChipButtons();
  if (all.length === 0) return;

  if (e.key === "ArrowUp") {
    e.preventDefault();
    e.stopPropagation();
    const targetIdx = Math.min(activeChipIndex.value, all.length - 1);
    all[targetIdx]?.focus({ preventScroll: true });
  } else if (!props.modelValue && e.key === "ArrowRight") {
    e.preventDefault();
    e.stopPropagation();
    activeChipIndex.value = 0;
    all[0]?.focus({ preventScroll: true });
  } else if (!props.modelValue && e.key === "ArrowLeft") {
    e.preventDefault();
    e.stopPropagation();
    const lastIdx = all.length - 1;
    activeChipIndex.value = Math.min(lastIdx, props.increments.length - 1);
    all[lastIdx]?.focus({ preventScroll: true });
  } else if (e.altKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    e.preventDefault();
    e.stopPropagation();
    const targetIdx = e.key === "ArrowRight" ? 0 : (all.length - 1);
    all[targetIdx]?.focus({ preventScroll: true });
  }
}

function addAmount(amount, idx) {
  if (idx !== undefined) activeChipIndex.value = idx;
  const current = Number(props.modelValue) || 0;
  emit("update:modelValue", current + amount);
}

// Clear leaves the page with the amount it cleared, so focus goes to the box
function reset() {
  emit("update:modelValue", "");
  focusInput();
}

defineExpose({
  focus: focusInput,
});
</script>
