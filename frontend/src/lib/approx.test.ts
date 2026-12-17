import { describe, expect, it } from "vitest";
import { roundedThreshold } from "./approx";

describe("roundedThreshold — the «40+» the overview pages show instead of an exact count", () => {
  it("is null below ten, where the exact count is shown", () => {
    for (const count of [0, 1, 5, 9]) expect(roundedThreshold(count)).toBeNull();
  });

  it("rounds down to the ten, so a count never reads as less than its tens", () => {
    expect(roundedThreshold(10)).toBe(10);
    expect(roundedThreshold(19)).toBe(10);
    expect(roundedThreshold(41)).toBe(40); // the D&D page said "30+" for 41 games once
    expect(roundedThreshold(48)).toBe(40);
    expect(roundedThreshold(99)).toBe(90);
  });

  it("steps by hundreds from 100 — there is no «400+» or «600+», only 300+ and 500+", () => {
    expect(roundedThreshold(100)).toBe(100);
    expect(roundedThreshold(237)).toBe(200);
    expect(roundedThreshold(299)).toBe(200);
    expect(roundedThreshold(300)).toBe(300);
    expect(roundedThreshold(499)).toBe(300);
    expect(roundedThreshold(500)).toBe(500);
    expect(roundedThreshold(699)).toBe(500);
    expect(roundedThreshold(700)).toBe(700);
    expect(roundedThreshold(999)).toBe(700);
  });

  it("goes by hundreds past a thousand", () => {
    expect(roundedThreshold(1000)).toBe(1000);
    expect(roundedThreshold(1097)).toBe(1000);
    expect(roundedThreshold(1111)).toBe(1100);
    expect(roundedThreshold(2350)).toBe(2300);
  });
});
