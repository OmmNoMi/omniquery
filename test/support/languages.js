// Puts the app and the survey in one language, for a test that is not about the two being apart.
// It takes the composable, so a spec that resets its modules passes the one it loaded.
export function setLanguages({ setLanguage, setSurveyLanguage }, lang) {
  setLanguage(lang);
  setSurveyLanguage(lang);
}
