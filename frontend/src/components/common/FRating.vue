<template>
  <div class="flex flex-col gap-2">
    <div
      role="radiogroup"
      :aria-label="ariaLabel || __('Rating')"
      :aria-required="ariaRequired"
      class="flex items-center gap-2"
    >
      <Button
        v-for="star in maxStars"
        :key="star"
        :ref="(el) => setStarRef(star, el)"
        role="radio"
        :aria-checked="modelValue === star ? 'true' : 'false'"
        :tabindex="modelValue === star || (modelValue === 0 && star === 1) ? 0 : -1"
        @click="selectStar(star)"
        @keydown="handleKeydown"
        class="p-2 text-4xl transition-transform active:scale-125 rounded-6 cursor-pointer"
        :label="__('{0} of {1}', [star, maxStars])"
      >
        <Star
          v-if="star <= (modelValue || 0)"
          class="w-6 h-6 text-amber-600 fill-amber-600 dark:text-amber-400 dark:fill-amber-400"
          aria-hidden="true"
        />
        <Star
          v-else
          class="w-6 h-6 text-slate-500 dark:text-slate-400"
          aria-hidden="true"
        />
      </Button>
      <Button
        v-if="modelValue"
        @click="clear"
        variant="ghost"
        class="ml-2"
        :label="__('Clear')"
      />
    </div>
    <div v-if="modelValue" v-bind="surveyTextAttrs" class="text-sm-semibold text-amber-700 dark:text-amber-400">
      {{ verbalLabel }}
    </div>
  </div>
</template>

<script setup>
import { computed, ref, nextTick } from "vue";
import { unrefElement } from "@vueuse/core";
import { Button } from "frappe-ui";
import { Star } from "lucide-vue-next";
import { useTranslation } from "../../composables/useTranslation";
import { markText } from "../../utils/text";

const props = defineProps({
  modelValue: {
    type: Number,
    default: 0,
  },
  maxStars: {
    type: Number,
    default: 5,
  },
  ariaLabel: {
    type: String,
    default: "",
  },
  ariaRequired: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(["update:modelValue", "enter"]);
const { __, surveyText, surveyTextAttrs } = useTranslation();

// frappe-ui Buttons, not their elements: unrefElement() reads the element where it is used
const starRefs = ref({});

function setStarRef(star, el) {
  if (el) {
    starRefs.value[star] = el;
  }
}

// what each star says is part of the answer, so it is in the survey's language
const verbalLabels = ((__) => ({
  1: __("Poor"),
  2: __("Fair"),
  3: __("Good"),
  4: __("Very good"),
  5: __("Excellent"),
}))(markText);

const verbalLabel = computed(() => surveyText(verbalLabels[props.modelValue]));

function selectStar(star) {
  emit("update:modelValue", star);
  nextTick(() => {
    unrefElement(starRefs.value[star])?.focus();
  });
}

function clear() {
  emit("update:modelValue", 0);
}

function handleKeydown(e) {
  // Enter moves on, as in every other question; left alone it would click the star again
  if (e.key === "Enter") {
    e.preventDefault();
    emit("enter");
    return;
  }
  const current = Number(props.modelValue) || 1;
  if (["ArrowRight", "ArrowUp"].includes(e.key) && current < props.maxStars) {
    e.preventDefault();
    selectStar(current + 1);
  } else if (["ArrowLeft", "ArrowDown"].includes(e.key) && current > 1) {
    e.preventDefault();
    selectStar(current - 1);
  } else if (e.key === "Home") {
    e.preventDefault();
    selectStar(1);
  } else if (e.key === "End") {
    e.preventDefault();
    selectStar(props.maxStars);
  }
}
</script>
