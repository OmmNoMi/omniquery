// A photo or signature is answered with the name of its file, { file: "<id>.webp" }. The picture itself
// stays in db.js's answer_files until the interview is sent (omniquery/services/answer_files.py).
export const isFileAnswer = (value) => typeof value?.file === "string" && Object.keys(value).length === 1;
