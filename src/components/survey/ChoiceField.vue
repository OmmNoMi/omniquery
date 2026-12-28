<template>
  <div>
    <!-- Quick search above the buttons, when there are more than 7 -->
    <div v-if="hasSearch" class="relative mb-3">
      <!-- the same search box as the survey catalog's -->
      <TextInput
        ref="searchInputRef"
        data-search-input
        type="text"
        size="lg"
        variant="outline"
        v-model="query"
        :placeholder="__('Search options...')"
        :aria-label="__('Search options')"
        @keydown.esc.prevent.stop="onSearchEsc"
        @keydown.enter.prevent="onSearchEnter"
        enterkeyhint="search"
        @keydown.down.prevent="focusOption(0)"
      >
        <template #prefix>
          <Search class="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
        </template>
        <!-- always passed: TextInput pads for a suffix only if the slot is there on first render -->
        <template #suffix>
          <Button v-if="query" variant="ghost" :label="__('Clear search')" :title="__('Clear search')" @mousedown.prevent @click="onClearSearch">
            <template #icon><X class="w-4 h-4" aria-hidden="true" /></template>
          </Button>
        </template>
      </TextInput>
      <div v-if="query" class="mt-1 px-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-medium">
        <span>{{ __('Showing') }} {{ shown.length }} {{ __('of') }} {{ options.length }}</span>
      </div>
    </div>

    <!-- a group (multi-select) cannot take aria-required, so it is described as Required (#19) -->
    <span v-if="multiple && required" :id="requiredId" class="sr-only">{{ __('Required') }}</span>
    <div
      :class="pills ? 'flex flex-wrap items-center gap-2' : ['grid gap-2.5', shown.length === 2 ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2']"
      :role="multiple ? 'group' : 'radiogroup'"
      :aria-labelledby="labelledby"
      v-bind="choiceGroupState({ multi: multiple, required, requiredId, descriptionId, errorId })"
      @keydown="onKeydown"
    >
      <Button
        v-for="(option, index) in shown"
        :key="option.value"
        :ref="(el) => { if (el) optionRefs[index] = el; }"
        :role="multiple ? 'checkbox' : 'radio'"
        :aria-checked="isSelected(option.value)"
        :tabindex="index === tabStop ? 0 : -1"
        @click="onOptionClick(option.value)"
        @focus="activeIndex = index"
        @keydown.enter.prevent.stop="moveOn"
        @keydown.space.prevent.stop="$emit('update:modelValue', withChoice(option.value))"
        v-bind="{ ...choiceButtonProps(isSelected(option.value)), ...surveyTextAttrs }"
        :size="pills ? 'md' : undefined"
        :class="!pills && 'w-full !h-auto !justify-start text-left px-3 py-3 sm:px-3.5 sm:py-3.5 rounded-7 gap-3 group active:scale-[0.98]'"
      >
        <!-- A square (choose several) or a circle (choose one), with the option's number key in it until
             chosen. In Button's prefix slot: its default slot is a truncating span, which would stack
             the shape above the text -->
        <template #prefix>
          <span
            v-if="!pills || multiple"
            :class="[
              'border-2 flex items-center justify-center text-xs font-mono font-bold transition shrink-0',
              pills ? 'size-4' : 'w-6 h-6',
              multiple ? 'rounded-[4px]' : 'rounded-full',
              isSelected(option.value)
                ? 'border-current'
                : 'bg-white dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 group-hover:border-emerald-400 group-hover:text-emerald-600'
            ]"
          >
            <template v-if="isSelected(option.value)">
              <Check v-if="multiple" :class="pills ? 'size-3' : 'w-3.5 h-3.5'" />
              <span v-else class="w-2.5 h-2.5 rounded-full bg-current"></span>
            </template>
            <span v-else-if="!pills">{{ index + 1 }}</span>
          </span>
        </template>

        <template v-if="pills">{{ option.label }}</template>
        <!-- wraps: whitespace-normal undoes the slot's truncate -->
        <div v-else class="min-w-0 whitespace-normal">
          <span class="text-sm-bold sm:text-base-bold leading-snug block">
            {{ option.label }}
          </span>
        </div>
      </Button>

      <div v-if="shown.length === 0" class="col-span-full py-6 text-center text-xs text-slate-500 dark:text-slate-400">
        {{ __('No matching options found') }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { unrefElement } from "@vueuse/core";
import { Button, TextInput } from "frappe-ui";
import { Check, Search, X } from "lucide-vue-next";
import { useRevealInPage } from "../../composables/useRevealInPage";
import { useTranslation } from "../../composables/useTranslation";
import { choiceButtonProps } from "../../utils/choiceButton";
import { choiceGroupState } from "../../utils/choiceGroup";

// Choices as buttons: one Tab stop, arrows between them, Space chooses, Enter moves on. As wide cards
// with a search box and number keys, or as `pills` (years, and a row of a group).
const props = defineProps({
  // { value, label }, from controlOptions
  options: { type: Array, required: true },
  modelValue: { type: [String, Number, Boolean, Object, Array], default: "" },
  multiple: { type: Boolean, default: false },
  pills: { type: Boolean, default: false },
  labelledby: { type: String, required: true },
  required: { type: Boolean, default: false },
  requiredId: { type: String, default: undefined },
  descriptionId: { type: String, default: undefined },
  errorId: { type: String, default: undefined },
});

// answered: a tap that finishes the answer. next: Enter. leave: Escape from an empty search box.
const emit = defineEmits(["update:modelValue", "answered", "next", "leave"]);
const { __, surveyTextAttrs } = useTranslation();
const revealInPage = useRevealInPage();

const query = ref("");
const searchInputRef = ref(null);
const hasSearch = computed(() => !props.pills && props.options.length > 7);
const shown = computed(() => {
  const text = query.value.toLowerCase().trim();
  return text ? props.options.filter((option) => option.label.toLowerCase().includes(text)) : props.options;
});

// a draft from when the question took one choice holds that choice, not a list
const chosenList = () => (Array.isArray(props.modelValue) ? props.modelValue : props.modelValue ? [props.modelValue] : []);

function isSelected(value) {
  if (props.multiple) return chosenList().includes(value);
  // a draft from when this was a switch holds true/false where the question's own choices are Yes/No
  if (typeof props.modelValue === "boolean" && typeof value === "string") {
    return value.trim().toLowerCase() === (props.modelValue ? "yes" : "no");
  }
  return props.modelValue === value;
}

// frappe-ui Buttons, not their elements: unrefElement() reads the element where it is used
const optionRefs = ref([]);
const optionButton = (index) => unrefElement(optionRefs.value[index]);
const focusOption = (index) => optionButton(index)?.focus({ preventScroll: true });

const activeIndex = ref(0);
const tabStop = computed(() => (activeIndex.value < shown.value.length ? activeIndex.value : 0));
const selectedIndex = () => shown.value.findIndex((option) => isSelected(option.value));

watch(
  () => shown.value.length,
  () => {
    optionRefs.value = [];
    activeIndex.value = Math.max(0, selectedIndex());
  },
  { immediate: true }
);
// an answer set from outside (a draft opening) takes the Tab stop with it
watch(
  () => (props.multiple ? null : props.modelValue),
  () => {
    if (selectedIndex() >= 0) activeIndex.value = selectedIndex();
  }
);

// the answer once `value` is chosen, or unticked where several can be
function withChoice(value) {
  if (!props.multiple) return value;
  const list = chosenList();
  return list.includes(value) ? list.filter((chosen) => chosen !== value) : [...list, value];
}

function onOptionClick(value) {
  const index = shown.value.findIndex((option) => option.value === value);
  if (index !== -1) activeIndex.value = index;
  emit("update:modelValue", withChoice(value));
  if (props.multiple) return;
  query.value = "";
  emit("answered", value);
}

function moveOn() {
  query.value = "";
  emit("next");
}

// Focuses the quick search box, with the caret after what is typed. frappe-ui TextInput exposes its
// input element as `inputElement`. Returns whether there was a box to focus.
function focusSearch() {
  const input = searchInputRef.value?.inputElement;
  if (!input) return false;
  input.focus({ preventScroll: true });
  input.setSelectionRange(input.value.length, input.value.length);
  return true;
}

function clearSearch() {
  query.value = "";
}

function onClearSearch() {
  clearSearch();
  nextTick(focusSearch);
}

function onSearchEsc() {
  if (query.value) clearSearch();
  else emit("leave");
}

function onSearchEnter() {
  if (shown.value.length > 1) return focusOption(0);
  if (shown.value.length === 1) onOptionClick(shown.value[0].value);
  moveOn();
}

const ARROWS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

function moveBy(key, from) {
  const count = shown.value.length;
  if (!count) return;
  // Up from the first option goes back to the search box
  if (key === "ArrowUp" && from === 0 && focusSearch()) return;
  const index = (from + ARROWS[key] + count) % count;
  activeIndex.value = index;
  focusOption(index);
  revealInPage(optionButton(index));
  if (!props.multiple) emit("update:modelValue", shown.value[index].value);
}

// Typing on the options or the card goes into the search box. Returns whether the key was taken.
function typeahead(e) {
  if (!hasSearch.value || e.ctrlKey || e.metaKey || e.altKey) return false;
  const erases = e.key === "Backspace" && query.value;
  if (!erases && (e.key.length !== 1 || e.key === " ")) return false;
  e.preventDefault();
  e.stopPropagation();
  // Into the box before the options narrow: the browser blurs a focused option as it is filtered
  // out, and focus leaving the card clears the search
  focusSearch();
  query.value = erases ? query.value.slice(0, -1) : query.value + e.key;
  nextTick(focusSearch);
  return true;
}

function onKeydown(e) {
  if (e.key in ARROWS) {
    e.preventDefault();
    e.stopPropagation();
    const focused = shown.value.findIndex((option, index) => optionButton(index) === document.activeElement);
    moveBy(e.key, Math.max(0, focused === -1 ? selectedIndex() : focused));
    return;
  }
  if (typeahead(e) || props.pills || hasSearch.value) return;
  // 1 to 9 choose an option, where there is no search box to type them into
  const option = /^[1-9]$/.test(e.key) && shown.value[Number(e.key) - 1];
  if (!option) return;
  e.preventDefault();
  e.stopPropagation();
  focusOption(Number(e.key) - 1);
  onOptionClick(option.value);
}

defineExpose({ focusSearch, clearSearch, typeahead });
</script>
