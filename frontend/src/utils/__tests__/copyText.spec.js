import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyText } from "../copyText.js";

const clipboard = (value) => Object.defineProperty(navigator, "clipboard", { value, configurable: true, writable: true });
const refused = () => clipboard({ writeText: vi.fn().mockRejectedValue(new Error("Write permission denied")) });

describe("copyText", () => {
  let before;
  beforeEach(() => (before = navigator.clipboard));
  afterEach(() => {
    clipboard(before);
    delete document.execCommand;
    document.body.innerHTML = "";
  });

  it("uses the clipboard API", async () => {
    clipboard({ writeText: vi.fn().mockResolvedValue() });
    document.execCommand = vi.fn();
    await copyText("R-1");
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("R-1");
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  it("falls back to execCommand inside the open dialog, and leaves focus where it was", async () => {
    clipboard(undefined);
    document.body.innerHTML = `<div role="dialog"><button>Copy</button></div>`;
    const button = document.querySelector("button");
    button.focus();
    let copied;
    document.execCommand = vi.fn(() => ((copied = document.querySelector("[role=dialog] textarea")?.value), true));
    await copyText("R-2");
    expect(copied).toBe("R-2");
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("throws the browser's reason when both ways are refused, so nobody is told it was copied", async () => {
    refused();
    document.execCommand = () => false;
    await expect(copyText("R-3")).rejects.toThrow("Write permission denied");
    clipboard(undefined);
    await expect(copyText("R-3")).rejects.toThrow("refused");
  });
});
