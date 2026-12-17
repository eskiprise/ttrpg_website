import { describe, expect, it } from "vitest";
import { formatGameTitle } from "./gameTitle";
import { truncate } from "./text";

describe("truncate", () => {
  it("leaves short text alone", () => {
    expect(truncate("Привіт", 10)).toBe("Привіт");
    expect(truncate("1234567890", 10)).toBe("1234567890");
  });

  it("cuts long text and says so with an ellipsis", () => {
    expect(truncate("Дуже довга біографія майстра", 9)).toBe("Дуже довг…");
  });
});

describe("formatGameTitle (re-exported for the pages)", () => {
  it("strips the poll wrapper", () => {
    expect(formatGameTitle("Оцінка (D&D: Шахти)")).toBe("D&D: Шахти");
  });
});
