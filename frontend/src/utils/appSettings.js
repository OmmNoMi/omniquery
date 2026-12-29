// A value of OmniQuery Settings, as the page brought it (www/omniquery.py), or the fallback when the page
// has none: one that was cached before the setting existed. Read when it is needed, not at import
export function appSetting(name, fallback) {
  const value = typeof window === "undefined" ? undefined : window.frappe?.omniquery_settings?.[name];
  return value ?? fallback;
}
