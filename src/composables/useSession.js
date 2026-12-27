import { computed } from "vue";
import { useTranslation } from "./useTranslation";

// The signed-in user as the portal page boots them (omniquery/www/omniquery.html).
// It does not change while the page is open: signing in or out reloads it.
export function booted(key) {
  return (typeof window !== "undefined" && window.frappe && window.frappe[key]) || "";
}

// The user_id cookie Frappe keeps beside the sid (set_user_info in frappe/auth.py); "" when there is none
export function cookieUser() {
  const entry = document.cookie.split(";").find((c) => c.trim().startsWith("user_id="));
  try {
    return entry ? decodeURIComponent(entry.trim().slice("user_id=".length)) : "";
  } catch (e) {
    return "";
  }
}

// The user whose work this device shows, saves and sends now. The page can be older than the sign-in: the
// service worker opens the last one kept, so the cookie's user comes first. A missing or Guest cookie
// says only that no session is open, and a surveyor still works offline as the page's user.
export function deviceUser() {
  const cookie = cookieUser();
  return cookie && cookie !== "Guest" ? cookie : booted("user");
}

// Who is using the app: greet them by full name, and show the email only where it adds something (#51).
export function useSession() {
  const { __ } = useTranslation();

  const email = computed(() => {
    const user = booted("user");
    return user === "Guest" ? "" : user;
  });
  const displayName = computed(() => booted("user_fullname").trim() || email.value || __("Guest Surveyor"));
  const userInitial = computed(() => displayName.value.charAt(0).toUpperCase());

  return { email, displayName, userInitial };
}
