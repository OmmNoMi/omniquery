<template>
  <img
    v-if="url"
    :src="url"
    :alt="alt"
    class="block w-auto max-w-full max-h-72 rounded-8 border border-slate-200 dark:border-slate-700"
  />
  <p v-else-if="missing" class="inset-box p-3 text-sm text-slate-700 dark:text-slate-300">
    {{ __('The picture is not on this device. It was added on another one, or removed after it was sent.') }}
  </p>
</template>

<script setup>
import { onBeforeUnmount, ref, watch } from "vue";
import { useTranslation } from "../../composables/useTranslation";
import { db } from "../../services/db";

// A photo or signature from this device's storage
const props = defineProps({
  file: { type: String, required: true },
  alt: { type: String, required: true },
});

const { __ } = useTranslation();
const url = ref("");
const missing = ref(false);

function release() {
  if (url.value) URL.revokeObjectURL(url.value);
  url.value = "";
}

watch(
  () => props.file,
  async (file) => {
    const saved = await db.answer_files.get(file).catch(() => null);
    if (file !== props.file) return;
    release();
    if (saved?.blob) url.value = URL.createObjectURL(saved.blob);
    missing.value = !url.value;
  },
  { immediate: true }
);

onBeforeUnmount(release);
</script>
