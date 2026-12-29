import { describe, it, expect, afterEach, vi } from "vitest";
import { useGPS } from "../useGPS";
import { fakeGeolocation, positionError } from "../../test/geolocation";

// What a response records about its location: the fix, or why there is none (#27)
describe("useGPS", () => {
  let restore;
  afterEach(() => {
    restore?.();
    vi.restoreAllMocks();
  });

  it("reports a browser without geolocation as Unsupported", () => {
    restore = fakeGeolocation(undefined);
    const { gpsStatus, gpsReport, captureGPS } = useGPS();
    captureGPS();
    expect(gpsStatus.value).toBe("unsupported");
    expect(gpsReport.value).toEqual({ status: "Unsupported" });
  });

  it("waits for and reuses a location as long as OmniQuery Settings say, 0 included", () => {
    restore = fakeGeolocation({ latitude: 1, longitude: 1, accuracy: 1 });
    const ask = vi.spyOn(navigator.geolocation, "getCurrentPosition");
    useGPS().captureGPS();
    expect(ask.mock.lastCall[2]).toMatchObject({ timeout: 12000, maximumAge: 60000 });
    window.frappe = { omniquery_settings: { gps_wait_seconds: 40, gps_reuse_seconds: 0 } };
    useGPS().captureGPS();
    delete window.frappe;
    expect(ask.mock.lastCall[2]).toMatchObject({ timeout: 40000, maximumAge: 0 });
  });

  it("reports Not captured before the surveyor asks for a location", () => {
    expect(useGPS().gpsReport.value).toEqual({ status: "Not captured" });
  });

  it("records the fix with its accuracy, rounded-4 to the metre", () => {
    restore = fakeGeolocation({ latitude: 26.9124, longitude: 75.7873, accuracy: 8.4 });
    const { gpsStatus, gpsReport, captureGPS } = useGPS();
    captureGPS();
    expect(gpsStatus.value).toBe("success");
    expect(gpsReport.value).toEqual({ latitude: 26.9124, longitude: 75.7873, accuracy: 8, status: "Captured" });
  });

  it("keeps a coordinate of 0 and an accuracy of 0", () => {
    restore = fakeGeolocation({ latitude: 0, longitude: 32.5, accuracy: 0 });
    const { gpsReport, captureGPS } = useGPS();
    captureGPS();
    expect(gpsReport.value).toEqual({ latitude: 0, longitude: 32.5, accuracy: 0, status: "Captured" });
  });

  it.each([
    [1, "denied", "Denied"],
    [2, "unavailable", "Unavailable"],
    [3, "timeout", "Timed out"],
  ])("names error code %i as %s and reports it as %s", (code, state, status) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    restore = fakeGeolocation(positionError(code));
    const { gpsStatus, gpsReport, captureGPS } = useGPS();
    captureGPS();
    expect(gpsStatus.value).toBe(state);
    expect(gpsReport.value).toEqual({ status });
  });

  it("reads the error code, not the browser's wording", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    restore = fakeGeolocation(positionError(2, "User denied access to the GPS chip"));
    const { gpsStatus, captureGPS } = useGPS();
    captureGPS();
    expect(gpsStatus.value).toBe("unavailable");
  });

  it("keeps the last fix when a retry fails", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    restore = fakeGeolocation({ latitude: 26.9, longitude: 75.8, accuracy: 5 });
    const { gpsStatus, gpsReport, captureGPS } = useGPS();
    captureGPS();
    restore();
    restore = fakeGeolocation(positionError(3));
    captureGPS();
    expect(gpsStatus.value).toBe("timeout");
    expect(gpsReport.value).toEqual({ latitude: 26.9, longitude: 75.8, accuracy: 5, status: "Captured" });
  });

  it("hands the fix to the question that asked for it", () => {
    restore = fakeGeolocation({ latitude: 26.9, longitude: 75.8, accuracy: 5.4 });
    const onFix = vi.fn();
    useGPS().captureGPS(onFix);
    expect(onFix).toHaveBeenCalledExactlyOnceWith({ latitude: 26.9, longitude: 75.8, accuracy: 5 });
  });

  it("hands nothing over when there is no fix", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    restore = fakeGeolocation(positionError(1));
    const onFix = vi.fn();
    useGPS().captureGPS(onFix);
    expect(onFix).not.toHaveBeenCalled();
  });

  it("forgets the last interview's location, even a fix still on its way", () => {
    const answers = [];
    const original = Object.getOwnPropertyDescriptor(navigator, "geolocation");
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: (ok) => answers.push(ok) } });
    restore = () => (original ? Object.defineProperty(navigator, "geolocation", original) : delete navigator.geolocation);

    const { gpsReport, gpsStatus, captureGPS, resetGPS } = useGPS();
    const onFix = vi.fn();
    captureGPS(onFix);
    resetGPS();
    answers[0]({ coords: { latitude: 26.9, longitude: 75.8, accuracy: 5 } });
    expect(onFix).not.toHaveBeenCalled();
    expect(gpsStatus.value).toBe("idle");
    expect(gpsReport.value).toEqual({ status: "Not captured" });
  });
});
