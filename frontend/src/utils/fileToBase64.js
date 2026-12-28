// A file or recording as a data URL. frappe-ui stopped exporting its own after 0.1. A file that cannot
// be read rejects, so the caller never uploads it as empty.
export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("The file could not be read"));
    reader.readAsDataURL(file);
  });
}
