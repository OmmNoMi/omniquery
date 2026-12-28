import { describe, it, expect } from "vitest";
import { answeredFix, formatFix, isFix, isLocationQuestion } from "../location";
import { buildResponsePayload } from "../responsePayload";
import { resolveResponseTitle } from "../responseTitle";

const questions = [{ question_code: "q_name" }, { question_code: "q_loc", field_type: "GPS Location" }];
const fix = { latitude: 0, longitude: 32.5, accuracy: 8 };
const payload = (responses, gps) => buildResponsePayload({ template: { name: "T", questions }, responses, responseId: "R", gps });

describe("a location question", () => {
  it.each([{ field_type: "GPS Location" }, { field_type: "Geolocation" }, { control_variant: "GPS Capture" }, { control_variant: "GPS" }])("is %o", (q) => {
    expect(isLocationQuestion(q)).toBe(true);
  });

  it("is not any other question", () => {
    expect(isLocationQuestion({ field_type: "Text" })).toBe(false);
    expect(isLocationQuestion(undefined)).toBe(false);
  });

  it("takes a coordinate of 0 as a fix, and text as none", () => {
    expect(isFix(fix)).toBe(true);
    expect(formatFix(fix)).toBe("0.0000, 32.5000");
    expect(isFix("26.9, 75.8")).toBe(false);
    expect(formatFix(undefined)).toBe("");
    expect(answeredFix(questions, { q_name: fix })).toBeNull();
  });
});

describe("the location a resumed draft already answered", () => {
  it("is sent when this session has no new fix", () => {
    expect(payload({ q_loc: fix }, { status: "Not captured" })).toMatchObject({ gps_latitude: 0, gps_longitude: 32.5, gps_accuracy: 8, gps_status: "Captured" });
  });

  it("gives way to a new fix", () => {
    const gps = { latitude: 26.9, longitude: 75.8, accuracy: 5, status: "Captured" };
    expect(payload({ q_loc: fix }, gps)).toMatchObject({ gps_latitude: 26.9, gps_accuracy: 5 });
  });

  it("leaves the reason alone when nothing was answered", () => {
    expect(payload({ q_name: "Sunita" }, { status: "Denied" })).toMatchObject({ gps_latitude: null, gps_status: "Denied" });
  });

  it("stays out of the response's title", () => {
    expect(resolveResponseTitle({ q_loc: fix, q_name: "Sunita" }, "{q_name} {q_loc}")).not.toContain("[object");
  });
});
