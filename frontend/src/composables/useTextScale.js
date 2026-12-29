import { ref, onMounted } from "vue";
import { appSetting } from "../utils/appSettings";

export function useTextScale() {
  const textSize = ref("md");

  function setTextSize(size) {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("omniquery_text_size", size);
    }
    showTextSize(size);
  }

  function showTextSize(size) {
    textSize.value = size;
    if (typeof document !== "undefined") {
      document.documentElement.classList.remove("text-scale-sm", "text-scale-md", "text-scale-lg", "text-scale-xl");
      document.documentElement.classList.add(`text-scale-${size}`);
    }
  }

  function cycleTextSize() {
    const sequence = ["md", "lg", "xl"];
    const currentIndex = sequence.indexOf(textSize.value);
    const nextIndex = (currentIndex + 1) % sequence.length;
    setTextSize(sequence[nextIndex]);
  }

  onMounted(() => {
    if (typeof localStorage !== "undefined") {
      // the site's size is shown, not saved, so a device that never chose follows a later change of it
      showTextSize(localStorage.getItem("omniquery_text_size") || appSetting("text_size", "md"));
    }
  });

  return {
    textSize,
    setTextSize,
    cycleTextSize,
  };
}
