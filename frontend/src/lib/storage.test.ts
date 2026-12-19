import { describe, expect, it, vi } from "vitest";
import { blockStorage } from "../test/blockedStorage";
import { readStored, removeStored, writeStored } from "./storage";

describe("storage that never throws", () => {
  it("keeps what is written, reads it back and forgets it on request", () => {
    writeStored("k", "v");
    expect(localStorage.getItem("k")).toBe("v");
    expect(readStored("k")).toBe("v");

    removeStored("k");
    expect(readStored("k")).toBeNull();
  });

  it("reads null for what was never stored", () => {
    expect(readStored("nothing-here")).toBeNull();
  });

  it("keeps an empty string as an empty string, not as missing", () => {
    writeStored("k", "");
    expect(readStored("k")).toBe("");
  });

  describe("when the browser refuses the page its storage", () => {
    it("reads nothing and writes and removes quietly", () => {
      const lift = blockStorage();
      try {
        expect(readStored("k")).toBeNull();
        expect(() => writeStored("k", "v")).not.toThrow();
        expect(() => removeStored("k")).not.toThrow();
      } finally {
        lift();
      }
      expect(localStorage.getItem("k")).toBeNull(); // nothing leaked through
    });
  });

  describe("when the storage is full", () => {
    it("drops the write without throwing, and can still read", () => {
      localStorage.setItem("old", "kept");
      const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      });

      expect(() => writeStored("k", "v")).not.toThrow();
      expect(readStored("old")).toBe("kept");
      expect(readStored("k")).toBeNull();

      setItem.mockRestore();
    });
  });
});
