<template>
  <div ref="root" class="flex flex-col gap-3">
    <Alert
      v-if="failed"
      theme="red"
      :title="__('This picture could not be used')"
      :description="__('Take it again, or choose another one. If it keeps happening, the phone may be out of space.')"
    />
    <AnswerPicture v-if="hasPhoto" :file="modelValue.file" :alt="`${__('Photo')}: ${label}`" />
    <p class="sr-only" role="status">{{ said }}</p>
    <div class="flex flex-wrap gap-2">
      <!-- not :loading, which disables the button and drops the surveyor's focus -->
      <Button
        v-for="(source, index) in sources"
        :key="source.camera"
        :data-answer-button="index === 0 || undefined"
        v-bind="index === 0 && !hasPhoto ? primaryButtonProps : softButtonProps"
        :size="size"
        :iconLeft="source.icon"
        :label="source.label"
        :aria-describedby="describedby"
        :aria-disabled="saving || undefined"
        @click="saving || take(source.camera)"
      />
      <Button v-if="hasPhoto" v-bind="softButtonProps" :size="size" :iconLeft="Trash2" :label="__('Remove photo')" @click="remove" />
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, ref } from "vue";
import { Alert, Button } from "frappe-ui";
import { Camera, Image, Trash2 } from "lucide-vue-next";
import { useTranslation } from "../../composables/useTranslation";
import { saveAnswerFile } from "../../services/answerFiles";
import { primaryButtonProps, softButtonProps } from "../../utils/brandButton";
import { isFileAnswer } from "../../utils/fileAnswer";
import { hasCamera, pickPicture, shrinkPicture } from "../../utils/picture";
import AnswerPicture from "../common/AnswerPicture.vue";

const props = defineProps({
  modelValue: { type: [String, Number, Boolean, Object, Array], default: "" },
  label: { type: String, required: true },
  size: { type: String, default: "lg" },
  describedby: { type: String, default: undefined },
});
const emit = defineEmits(["update:modelValue"]);
const { __ } = useTranslation();

const root = ref(null);
const saving = ref(false);
const failed = ref(false);
const said = ref("");
const hasPhoto = computed(() => isFileAnswer(props.modelValue));

// a computer's picker has no camera to open, so there it is one button, not two that do the same
const sources = computed(() => [
  ...(hasCamera() ? [{ camera: true, icon: Camera, label: hasPhoto.value ? __("Retake photo") : __("Take photo") }] : []),
  { camera: false, icon: Image, label: hasPhoto.value ? __("Choose another photo") : __("Choose a photo") },
]);

async function take(camera) {
  const picked = await pickPicture({ camera });
  if (!picked) return;
  saving.value = true;
  failed.value = false;
  said.value = "";
  try {
    emit("update:modelValue", await saveAnswerFile(await shrinkPicture(picked), { kind: "photo" }));
    said.value = __("Photo added");
  } catch (e) {
    console.warn("Could not keep the photo:", e);
    failed.value = true;
  } finally {
    saving.value = false;
  }
}

async function remove() {
  emit("update:modelValue", "");
  said.value = __("Photo removed");
  await nextTick();
  root.value?.querySelector("button[data-answer-button]")?.focus();
}
</script>
