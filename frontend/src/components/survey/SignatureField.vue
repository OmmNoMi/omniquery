<template>
  <div ref="root" class="flex flex-col gap-3">
    <Alert v-if="failed" theme="red" :title="__('The signature could not be saved')" :description="__('Sign again, or type the name instead.')" />
    <template v-if="typing">
      <TextInput
        v-bind="inputState"
        type="text"
        autocomplete="off"
        enterkeyhint="next"
        variant="outline"
        :size="size"
        :placeholder="__('Full name of the person signing')"
        :modelValue="typeof modelValue === 'string' ? modelValue : ''"
        @update:modelValue="$emit('update:modelValue', $event)"
        @keydown.enter="$emit('next', $event)"
      />
      <div>
        <Button v-bind="softButtonProps" :size="size" :iconLeft="PenLine" :label="__('Sign on the screen instead')" @click="setTyping(false)" />
      </div>
    </template>
    <template v-else>
      <AnswerPicture v-if="showsSaved" :file="modelValue.file" :alt="`${__('Signature')}: ${label}`" />
      <!-- the pad keeps its shape on every screen, so a turned phone does not bend the signature -->
      <canvas
        v-else
        ref="pad"
        width="1000"
        height="400"
        role="img"
        :aria-label="`${label}: ${__('Sign here with a finger, a pen or the mouse')}`"
        class="block w-full max-w-xl rounded-8 border border-slate-400 dark:border-slate-500 touch-none cursor-crosshair"
        @pointerdown="startLine"
        @pointermove="drawLine"
        @pointerup="endLine"
        @pointercancel="endLine"
      />
      <p v-if="!hasSignature" class="text-sm text-slate-600 dark:text-slate-300">{{ __('Sign in the white box.') }}</p>
      <p class="sr-only" role="status">{{ said }}</p>
      <div class="flex flex-wrap gap-2">
        <Button
          v-if="hasSignature"
          v-bind="softButtonProps"
          :size="size"
          :iconLeft="Eraser"
          :label="__('Clear and sign again')"
          @click="clear"
        />
        <Button
          data-answer-button
          v-bind="softButtonProps"
          :size="size"
          :iconLeft="Keyboard"
          :label="__('Type the name instead')"
          :aria-describedby="inputState['aria-describedby']"
          @click="setTyping(true)"
        />
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from "vue";
import { Alert, Button, TextInput } from "frappe-ui";
import { Eraser, Keyboard, PenLine } from "lucide-vue-next";
import { useTranslation } from "../../composables/useTranslation";
import { saveAnswerFile } from "../../services/answerFiles";
import { softButtonProps } from "../../utils/brandButton";
import { isFileAnswer } from "../../utils/fileAnswer";
import { canvasPicture } from "../../utils/picture";
import AnswerPicture from "../common/AnswerPicture.vue";

// A signature drawn on the screen, or the name typed by someone who cannot draw one: with a keyboard, a
// screen reader, or a hand that does not hold a pen.
const props = defineProps({
  modelValue: { type: [String, Number, Boolean, Object, Array], default: "" },
  label: { type: String, required: true },
  size: { type: String, default: "lg" },
  inputState: { type: Object, default: () => ({}) },
});
const emit = defineEmits(["update:modelValue", "next"]);
const { __ } = useTranslation();

const root = ref(null);
const pad = ref(null);
const typing = ref(typeof props.modelValue === "string" && props.modelValue !== "");
// drawn since this question opened: the pad itself shows it, so the saved picture does not replace it
const drawn = ref(false);
const failed = ref(false);
const said = ref("");
const hasSignature = computed(() => drawn.value || isFileAnswer(props.modelValue));
const showsSaved = computed(() => isFileAnswer(props.modelValue) && !drawn.value);
let drawing = false;
// each line saves the whole signature; only the newest save may become the answer
let latest = 0;

function wipe() {
  const context = pad.value?.getContext?.("2d");
  if (!context) return;
  // paper and ink, the same in dark mode, where a saved signature must read too
  context.fillStyle = "white";
  context.fillRect(0, 0, pad.value.width, pad.value.height);
  context.strokeStyle = "black";
  context.lineWidth = 5;
  context.lineCap = context.lineJoin = "round";
}
onMounted(wipe);

function pointOnPad(event) {
  const box = pad.value.getBoundingClientRect();
  return [((event.clientX - box.left) * pad.value.width) / box.width, ((event.clientY - box.top) * pad.value.height) / box.height];
}

function startLine(event) {
  if (!event.isPrimary || event.button) return;
  event.preventDefault();
  pad.value.setPointerCapture(event.pointerId);
  drawing = true;
  drawn.value = true;
  const context = pad.value.getContext("2d");
  context.beginPath();
  context.moveTo(...pointOnPad(event));
  // a tap is a dot
  context.lineTo(...pointOnPad(event));
  context.stroke();
}

function drawLine(event) {
  if (!drawing || !event.isPrimary) return;
  const context = pad.value.getContext("2d");
  context.lineTo(...pointOnPad(event));
  context.stroke();
}

async function endLine(event) {
  if (!drawing || !event.isPrimary) return;
  drawing = false;
  const save = ++latest;
  try {
    const answer = await saveAnswerFile(await canvasPicture(pad.value), { kind: "signature" });
    if (save !== latest) return;
    failed.value = false;
    emit("update:modelValue", answer);
  } catch (e) {
    console.warn("Could not keep the signature:", e);
    if (save === latest) failed.value = true;
  }
}

async function clear() {
  latest++;
  drawn.value = false;
  emit("update:modelValue", "");
  said.value = __("Signature cleared");
  await nextTick();
  wipe();
  root.value?.querySelector("button[data-answer-button]")?.focus();
}

async function setTyping(on) {
  latest++;
  typing.value = on;
  drawn.value = false;
  failed.value = false;
  emit("update:modelValue", "");
  await nextTick();
  if (!on) wipe();
  root.value?.querySelector(on ? "input" : "button[data-answer-button]")?.focus();
}
</script>
