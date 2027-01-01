// Taking a picture with what every browser has: its file picker, which opens the camera on a phone,
// and a canvas, which makes it small enough to send from a village and leaves out what a camera hides
// in the file, such as where it was taken.
const LONGEST_SIDE = 1600;

export const hasCamera = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;

// The chosen picture, or null when the surveyor closes the picker
export function pickPicture({ camera = false } = {}) {
  return new Promise((resolve) => {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "image/*";
    if (camera) picker.setAttribute("capture", "environment");
    picker.hidden = true;
    const done = (file) => {
      picker.remove();
      resolve(file);
    };
    picker.addEventListener("change", () => done(picker.files[0] || null));
    picker.addEventListener("cancel", () => done(null));
    document.body.appendChild(picker);
    picker.click();
  });
}

const toBlob = (canvas, type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.8));

// A canvas as a WebP picture, or a JPEG where the browser cannot write WebP (Safari gives a PNG instead)
export async function canvasPicture(canvas) {
  const webp = await toBlob(canvas, "image/webp");
  const picture = webp?.type === "image/webp" ? webp : await toBlob(canvas, "image/jpeg");
  if (!picture) throw new Error("The picture could not be written");
  return picture;
}

export async function shrinkPicture(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  // a see-through picture would turn black as a JPEG
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvasPicture(canvas);
}
