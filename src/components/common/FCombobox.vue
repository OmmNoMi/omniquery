<template>
  <div class="relative w-full text-left" ref="rootContainer" data-f-combobox>
    <div class="relative flex items-center w-full">
      <!-- Trigger Button -->
      <Button
        ref="triggerBtn"
        variant="outline"
        size="lg"
        role="combobox"
        :aria-expanded="isOpen ? 'true' : 'false'"
        aria-haspopup="listbox"
        :label="ariaLabel || __('Select options')"
        :iconRight="ChevronDown"
        :disabled="disabled"
        @click="toggleCombobox"
        @keydown="onTriggerKeydown"
        class="w-full min-h-[50px] !justify-between text-left"
      >
        <!-- One line: the first choice, then how many more -->
        <span class="flex items-center gap-2 min-w-0" :class="{ 'pr-8': canClear }">
          <span v-if="displayLabel" v-bind="surveyTextAttrs" class="truncate font-semibold">{{ displayLabel }}</span>
          <span v-else class="truncate font-medium text-ink-gray-6">
            {{ placeholder || (multiple ? __('Select options...') : __('Select an option...')) }}
          </span>
          <Badge v-if="multiple && selectedOptions.length > 1" theme="gray" size="md" class="shrink-0" :label="`+${selectedOptions.length - 1} ${__('more')}`" />
        </span>
      </Button>

      <!-- Clear button: a sibling over the trigger, since a button can't hold a button -->
      <Button
        v-if="canClear"
        variant="ghost"
        size="md"
        :icon="X"
        :label="__('Clear selection')"
        class="absolute right-9"
        @click.stop="clearAll"
      />
    </div>

    <!-- Dropdown Popover Panel -->
    <div
      v-if="isOpen"
      class="absolute left-0 right-0 z-50 mt-1.5 card shadow-2xl p-2 text-slate-900 dark:text-white"
    >
      <!-- Search Input -->
      <div class="relative px-1 pt-1 pb-2">
        <TextInput
          ref="searchInput"
          :modelValue="searchQuery"
          @update:modelValue="(val) => (searchQuery = val)"
          type="text"
          size="md"
          variant="outline"
          :placeholder="searchPlaceholder || __('Search options...')"
          @keydown="onSearchKeydown"
          enterkeyhint="done"
          class="w-full"
          aria-autocomplete="list"
          :aria-controls="listId"
          :aria-activedescendant="filteredOptions.length ? optionId(highlightedIndex) : undefined"
        >
          <template #prefix><Search class="size-4 text-ink-gray-6" aria-hidden="true" /></template>
          <template #suffix>
            <Button
              v-if="searchQuery"
              variant="ghost"
              size="sm"
              :icon="X"
              :label="__('Clear search')"
              @mousedown.prevent
              @click="onClearSearch"
            />
          </template>
        </TextInput>
      </div>

      <!-- Count Header -->
      <div class="flex items-center justify-between px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700/60 mb-1">
        <span>{{ filteredOptions.length }} {{ __('choices') }}</span>
        <span v-if="multiple" class="text-blue-600 dark:text-blue-400">
          {{ selectedList.length }} {{ __('selected') }}
        </span>
      </div>

      <!-- Scrollable Options List: Chip / Button Cards Grid -->
      <div class="max-h-72 overflow-y-auto p-1" ref="optionsList">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2" role="listbox" :id="listId" :aria-label="ariaLabel || __('Select options')" :aria-multiselectable="multiple ? 'true' : 'false'">
          <Button
            v-for="(option, index) in filteredOptions"
            :key="option.value"
            :ref="(el) => { if (el) optionRefs[index] = el; }"
            role="option"
            :id="optionId(index)"
            tabindex="-1"
            :aria-selected="isOptionSelected(option.value) ? 'true' : 'false'"
            @click="selectOption(option)"
            @mouseenter="highlightedIndex = index"
            @focus="highlightedIndex = index"
            @keydown="onOptionKeydown"
            v-bind="{ ...choiceButtonProps(isOptionSelected(option.value)), ...surveyTextAttrs }"
            class="w-full !h-auto min-h-11 !justify-start text-left px-3 py-2.5 rounded-7 gap-2.5"
            :class="{ 'outline outline-2 outline-offset-1 outline-current': index === highlightedIndex }"
          >
            <!-- A square for many answers, a circle for one -->
            <template #prefix>
              <span
                class="size-5 border-2 border-current flex items-center justify-center shrink-0"
                :class="multiple ? 'rounded-[4px]' : 'rounded-full'"
                aria-hidden="true"
              >
                <Check v-if="multiple && isOptionSelected(option.value)" class="size-3.5" />
                <span v-else-if="isOptionSelected(option.value)" class="size-2 rounded-full bg-current"></span>
              </span>
            </template>
            <span class="text-sm-semibold leading-snug">{{ option.label }}</span>
          </Button>
        </div>

        <div v-if="filteredOptions.length === 0" class="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
          <div>{{ __('No options found') }}</div>
        </div>
      </div>

      <!-- Multiselect Bottom Action Footer (Clean Done Button on Right, No Duplicate Selected Count) -->
      <div v-if="multiple" class="pt-2 mt-1 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-end px-1">
        <Button v-bind="primaryButtonProps" size="md" :label="__('Done')" @click="closeCombobox" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, nextTick, watch, onMounted, onUnmounted, useId } from "vue";
import { unrefElement } from "@vueuse/core";
import { Badge, Button, TextInput } from "frappe-ui";
import { Check, ChevronDown, Search, X } from "lucide-vue-next";
import { primaryButtonProps } from "../../utils/brandButton";
import { choiceButtonProps } from "../../utils/choiceButton";
import { useTranslation } from "../../composables/useTranslation";

const props = defineProps({
  modelValue: {
    type: [String, Number, Array],
    default: "",
  },
  options: {
    type: Array,
    default: () => [],
  },
  multiple: {
    type: Boolean,
    default: false,
  },
  placeholder: {
    type: String,
    default: "",
  },
  searchPlaceholder: {
    type: String,
    default: "",
  },
  disabled: {
    type: Boolean,
    default: false,
  },
  clearable: {
    type: Boolean,
    default: true,
  },
  ariaLabel: {
    type: String,
    default: "Select options",
  },
});

const emit = defineEmits(["update:modelValue", "enter"]);
const { __, surveyTextAttrs } = useTranslation();

const isOpen = ref(false);
const searchQuery = ref("");
const searchInput = ref(null);
const triggerBtn = ref(null);
const rootContainer = ref(null);
const highlightedIndex = ref(0);
// the arrow keys were used since the last typing, so Space means the highlighted option, not a space
let arrowed = false;
const listId = useId();
const optionId = (index) => `${listId}-option-${index}`;
// frappe-ui Buttons, not their elements: unrefElement() reads the element where it is used
const optionRefs = ref([]);

// the labels come translated (controlOptions), in the survey's language
const normalizedOptions = computed(() => {
  return props.options.map((opt) => {
    if (typeof opt === "object" && opt !== null) {
      return { value: opt.value || opt.label, label: opt.label || opt.value };
    }
    return { value: opt, label: String(opt) };
  });
});

const selectedList = computed(() => {
  if (props.multiple) {
    return Array.isArray(props.modelValue) ? props.modelValue : (props.modelValue ? [props.modelValue] : []);
  }
  return props.modelValue !== "" && props.modelValue !== null && props.modelValue !== undefined ? [props.modelValue] : [];
});

const selectedOptions = computed(() => {
  return selectedList.value.map((val) => {
    const found = normalizedOptions.value.find((o) => String(o.value) === String(val));
    return found || { value: val, label: String(val) };
  });
});

const hasSelection = computed(() => selectedList.value.length > 0);

const canClear = computed(() => props.clearable && hasSelection.value && !props.disabled);

const displayLabel = computed(() => {
  if (selectedOptions.value.length === 0) return "";
  return selectedOptions.value[0].label;
});

const filteredOptions = computed(() => {
  if (!searchQuery.value) return normalizedOptions.value;
  const q = searchQuery.value.toLowerCase();
  return normalizedOptions.value.filter((o) => o.label.toLowerCase().includes(q));
});

function isOptionSelected(val) {
  return selectedList.value.some((item) => String(item) === String(val));
}

function toggleCombobox() {
  isOpen.value ? closeCombobox() : openCombobox();
}

function openCombobox() {
  isOpen.value = true;
}

// a ref on a frappe-ui Button holds the component; TextInput has its own focus()
function focusTrigger() {
  unrefElement(triggerBtn.value)?.focus();
}

function focusSearch() {
  searchInput.value?.focus({ preventScroll: true });
}

function closeCombobox() {
  isOpen.value = false;
  searchQuery.value = "";
  focusTrigger();
}

// Enter moves to the next question, as in every other question
function moveOn() {
  closeCombobox();
  emit("enter");
}

function onTriggerKeydown(e) {
  if (e.key === "Enter" && !isOpen.value && hasSelection.value) {
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) moveOn();
  } else if (["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Enter", " "].includes(e.key)) {
    e.preventDefault();
    e.stopPropagation();
    openCombobox();
  } else if (e.key === "Escape" && isOpen.value) {
    e.preventDefault();
    e.stopPropagation();
    closeCombobox();
  }
}

// Enter: in a list of many answers Space ticks, so Enter is done with the list, except that it first
// ticks a match just searched for. In a list of one answer it picks the option.
function onListEnter() {
  const opt = filteredOptions.value[highlightedIndex.value];
  if (props.multiple && !searchQuery.value) return moveOn();
  if (!opt) return;
  if (!props.multiple) {
    selectOption(opt);
    emit("enter");
  } else if (isOptionSelected(opt.value)) {
    moveOn();
  } else {
    selectOption(opt);
    searchQuery.value = "";
  }
}

// a clicked option has focus, so it takes the same keys as the search box
function onOptionKeydown(e) {
  if (!["ArrowDown", "ArrowUp", "Enter", " ", "Escape"].includes(e.key)) return;
  onSearchKeydown(e);
  if (e.key.startsWith("Arrow")) unrefElement(optionRefs.value[highlightedIndex.value])?.focus({ preventScroll: true });
}

function onSearchKeydown(e) {
  if (e.isComposing) return;
  const inSearch = e.target?.tagName === "INPUT";
  if (e.key === " " && (!inSearch || !searchQuery.value || arrowed)) {
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) selectHighlighted();
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    e.stopPropagation();
    moveHighlight(e.key === "ArrowDown" ? 1 : -1);
  } else if (e.key === "Enter") {
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) onListEnter();
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    closeCombobox();
  } else if (e.key === "Backspace" && !searchQuery.value && props.multiple && selectedList.value.length > 0) {
    removeOption(selectedList.value[selectedList.value.length - 1]);
  }
}

function moveHighlight(direction) {
  const len = filteredOptions.value.length;
  if (len === 0) return;
  arrowed = true;
  highlightedIndex.value = (highlightedIndex.value + direction + len) % len;
  scrollToHighlighted();
}

function selectHighlighted() {
  const opt = filteredOptions.value[highlightedIndex.value];
  if (opt) selectOption(opt);
}

function scrollToHighlighted() {
  nextTick(() => {
    const el = unrefElement(optionRefs.value[highlightedIndex.value]);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  });
}

function selectOption(opt) {
  if (props.multiple) {
    const list = [...selectedList.value];
    const idx = list.findIndex((item) => String(item) === String(opt.value));
    if (idx > -1) list.splice(idx, 1);
    else list.push(opt.value);
    emit("update:modelValue", list);
  } else {
    emit("update:modelValue", opt.value);
    closeCombobox();
  }
}

function removeOption(val) {
  const list = selectedList.value.filter((item) => String(item) !== String(val));
  emit("update:modelValue", list);
}

function clearAll() {
  emit("update:modelValue", props.multiple ? [] : "");
  if (isOpen.value) focusSearch();
}

function handleClickOutside(e) {
  if (rootContainer.value && !rootContainer.value.contains(e.target)) {
    isOpen.value = false;
  }
}

function onClearSearch() {
  searchQuery.value = "";
  nextTick(() => {
    focusSearch();
  });
}

watch(searchQuery, () => {
  arrowed = false;
  highlightedIndex.value = 0;
  optionRefs.value = [];
});

watch(isOpen, async (open) => {
  if (open) {
    arrowed = false;
    // on the answer already chosen, so opening the list and pressing Enter keeps it
    highlightedIndex.value = Math.max(0, normalizedOptions.value.findIndex((o) => isOptionSelected(o.value)));
    optionRefs.value = [];
    await nextTick();
    focusSearch();
    scrollToHighlighted();
  } else {
    searchQuery.value = "";
  }
});

onMounted(() => {
  document.addEventListener("click", handleClickOutside);
});

onUnmounted(() => {
  document.removeEventListener("click", handleClickOutside);
});

defineExpose({
  focus: () => focusTrigger(),
});
</script>
