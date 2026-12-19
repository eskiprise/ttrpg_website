import { describe, expect, it } from "vitest";
import {
  ACHIEVEMENTS,
  LEVEL_THRESHOLDS,
  LEVEL_TITLES,
  MAX_PLAYER_LEVEL,
  applyXp,
} from "./gamification";
import { POLL_RATING_MAX, POLL_RATING_MIN } from "./types";

describe("levels", () => {
  // The poll bot keeps its own copy of these numbers (ttrpg_poll_bot/lambda_handler.py).
  // If this test has to change, change the bot's LEVEL_THRESHOLDS the same way.
  it("needs 100 XP for level 2 and about 20% more for each step after", () => {
    expect(LEVEL_THRESHOLDS).toEqual([100, 120, 140, 160, 190, 220, 260, 310, 370]);
  });

  it("has a threshold for every step up to the top level, and a title for every level", () => {
    expect(LEVEL_THRESHOLDS).toHaveLength(MAX_PLAYER_LEVEL - 1);
    expect(LEVEL_TITLES).toHaveLength(MAX_PLAYER_LEVEL);
    for (const { title, emoji } of LEVEL_TITLES) expect(title && emoji).toBeTruthy();
  });

  it("keeps every step harder than the last", () => {
    for (let i = 1; i < LEVEL_THRESHOLDS.length; i += 1) expect(LEVEL_THRESHOLDS[i]).toBeGreaterThan(LEVEL_THRESHOLDS[i - 1]);
  });
});

describe("applyXp", () => {
  it("adds XP within a level", () => {
    expect(applyXp(1, 0, 10)).toEqual({ level: 1, currentXp: 10 });
  });

  it("levels up exactly at the threshold, starting the next level at zero", () => {
    expect(applyXp(1, 90, 10)).toEqual({ level: 2, currentXp: 0 });
  });

  it("carries the overflow into the next level", () => {
    expect(applyXp(1, 95, 20)).toEqual({ level: 2, currentXp: 15 });
  });

  it("can climb several levels at once", () => {
    expect(applyXp(1, 0, 100 + 120 + 50)).toEqual({ level: 3, currentXp: 50 });
  });

  it("stops at the top level and keeps counting XP there", () => {
    const total = LEVEL_THRESHOLDS.reduce((sum, t) => sum + t, 0);
    expect(applyXp(1, 0, total)).toEqual({ level: MAX_PLAYER_LEVEL, currentXp: 0 });
    expect(applyXp(MAX_PLAYER_LEVEL, 5, 1000)).toEqual({ level: MAX_PLAYER_LEVEL, currentXp: 1005 });
  });

  it("changes nothing for no XP", () => {
    expect(applyXp(4, 33, 0)).toEqual({ level: 4, currentXp: 33 });
  });
});

describe("achievements", () => {
  it("have unique ids", () => {
    const ids = ACHIEVEMENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("get harder within a category", () => {
    for (const category of ["gamesPlayed", "feedbackGiven"] as const) {
      const thresholds = ACHIEVEMENTS.filter((a) => a.category === category).map((a) => a.threshold);
      expect(thresholds).toEqual([...thresholds].sort((a, b) => a - b));
      expect(new Set(thresholds).size).toBe(thresholds.length);
    }
  });

  it("include one for reaching the top level", () => {
    expect(ACHIEVEMENTS.find((a) => a.category === "level")).toMatchObject({ id: "max_level", threshold: MAX_PLAYER_LEVEL });
  });

  it("each carry the text the Mini App shows", () => {
    for (const a of ACHIEVEMENTS) expect(a.title && a.description && a.emoji && a.tier).toBeTruthy();
  });
});

describe("poll ratings", () => {
  it("run from 1 to 10 — the Mini App's poll options mirror this", () => {
    expect([POLL_RATING_MIN, POLL_RATING_MAX]).toEqual([1, 10]);
  });
});
