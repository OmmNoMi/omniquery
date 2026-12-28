import { afterEach, describe, expect, it, vi } from "vitest";
import { fileToBase64 } from "../fileToBase64.js";

describe("fileToBase64", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gives the file as a data URL", async () => {
    expect(await fileToBase64(new Blob(["hi"], { type: "text/plain" }))).toBe("data:text/plain;base64,aGk=");
  });

  it("rejects a file that cannot be read, so it is never uploaded as empty", async () => {
    vi.stubGlobal("FileReader", class {
      error = new Error("gone");
      readAsDataURL() { this.onerror(); }
    });
    await expect(fileToBase64(new Blob([]))).rejects.toThrow("gone");
  });
});
