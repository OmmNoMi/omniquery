import { computed, ref } from "vue";
import { appSetting } from "../utils/appSettings";
import { isFix } from "../utils/location";

// GeolocationPositionError codes (W3C Geolocation API)
const ERROR_STATES = { 1: "denied", 2: "unavailable", 3: "timeout" };

// The words the server stores in gps_status (omniquery/services/location.py)
const SERVER_STATUS = {
  denied: "Denied",
  unavailable: "Unavailable",
  timeout: "Timed out",
  unsupported: "Unsupported",
};

/**
 * gpsStatus: idle | locating | success | denied | unavailable | timeout | unsupported.
 * gpsReport is what a response records: the last fix with its accuracy, or why there is none (#27).
 */
export function useGPS() {
  const gpsStatus = ref("idle");
  const gpsCoords = ref(null);
  const gpsAccuracy = ref(null);

  const gpsReport = computed(() => {
    if (gpsCoords.value) return { ...gpsCoords.value, accuracy: gpsAccuracy.value, status: "Captured" };
    return { status: SERVER_STATUS[gpsStatus.value] || "Not captured" };
  });

  // a fix that arrives after a newer request, or after the interview it was for, is dropped
  let request = 0;

  function resetGPS() {
    request += 1;
    gpsStatus.value = "idle";
    gpsCoords.value = null;
    gpsAccuracy.value = null;
  }

  // a resumed draft's gpsReport, as it was saved with the draft (#133)
  function restoreGPS(report) {
    resetGPS();
    if (isFix(report)) {
      gpsCoords.value = { latitude: report.latitude, longitude: report.longitude };
      gpsAccuracy.value = report.accuracy;
      gpsStatus.value = "success";
    } else {
      gpsStatus.value = Object.keys(SERVER_STATUS).find((state) => SERVER_STATUS[state] === report?.status) || "idle";
    }
  }

  // onFix gets { latitude, longitude, accuracy }
  function captureGPS(onFix) {
    const current = (request += 1);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      gpsStatus.value = "unsupported";
      return;
    }
    gpsStatus.value = "locating";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (current !== request) return;
        gpsCoords.value = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        };
        gpsAccuracy.value = Math.round(pos.coords.accuracy);
        gpsStatus.value = "success";
        onFix?.({ ...gpsCoords.value, accuracy: gpsAccuracy.value });
      },
      (err) => {
        if (current !== request) return;
        console.warn("[GPS Warning]", err);
        gpsStatus.value = ERROR_STATES[err.code] || "unavailable";
      },
      {
        enableHighAccuracy: true,
        timeout: appSetting("gps_wait_seconds", 12) * 1000,
        maximumAge: appSetting("gps_reuse_seconds", 60) * 1000,
      }
    );
  }

  return {
    gpsStatus,
    gpsCoords,
    gpsAccuracy,
    gpsReport,
    captureGPS,
    resetGPS,
    restoreGPS,
  };
}
