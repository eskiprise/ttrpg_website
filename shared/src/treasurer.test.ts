import { describe, expect, it } from "vitest";
import type { MonthlyPlayer, MonthlyPlayersSummary } from "./types";
import { formatMoney, formatPaymentList, gamesLabel, monthLabel, peopleLabel, shiftMonth } from "./treasurer";

/** Money and spaces as a reader sees them: non-breaking spaces become plain ones. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

const player = (name: string, games: number, extra: Partial<MonthlyPlayer> = {}): MonthlyPlayer => ({
  telegramUserId: 1,
  name,
  games: Array.from({ length: games }, (_, i) => ({ pollId: `p${i}`, title: `Гра ${i}`, playedAt: "2026-11-05T17:00:00.000Z" })),
  ...extra,
});

describe("the word that goes with a count", () => {
  it("picks the Ukrainian form: one, few, many", () => {
    const forms = (count: number) => [gamesLabel(count), peopleLabel(count)];
    expect(forms(1)).toEqual(["1 гра", "1 учасник"]);
    expect(forms(2)).toEqual(["2 гри", "2 учасники"]);
    expect(forms(4)).toEqual(["4 гри", "4 учасники"]);
    expect(forms(5)).toEqual(["5 ігор", "5 учасників"]);
    expect(forms(0)).toEqual(["0 ігор", "0 учасників"]);
  });

  it("gets the teens right: 11–14 are 'many' although they end in 1–4", () => {
    for (const count of [11, 12, 13, 14]) expect(gamesLabel(count)).toBe(`${count} ігор`);
  });

  it("goes back to 'one' and 'few' at 21–24, 31, 101", () => {
    expect(gamesLabel(21)).toBe("21 гра");
    expect(gamesLabel(22)).toBe("22 гри");
    expect(gamesLabel(25)).toBe("25 ігор");
    expect(gamesLabel(101)).toBe("101 гра");
    expect(peopleLabel(31)).toBe("31 учасник");
  });
});

describe("monthLabel", () => {
  it("names the month on its own, with the year after it and no 'р.'", () => {
    expect(monthLabel("2026-11")).toBe("листопад 2026");
    expect(monthLabel("2027-01")).toBe("січень 2027");
  });

  it("knows all twelve", () => {
    const names = Array.from({ length: 12 }, (_, i) => monthLabel(`2026-${String(i + 1).padStart(2, "0")}`).split(" ")[0]);
    expect(names).toEqual([
      "січень", "лютий", "березень", "квітень", "травень", "червень",
      "липень", "серпень", "вересень", "жовтень", "листопад", "грудень",
    ]);
  });
});

describe("shiftMonth", () => {
  it("steps within a year", () => {
    expect(shiftMonth("2026-09", 1)).toBe("2026-10");
    expect(shiftMonth("2026-09", -1)).toBe("2026-08");
    expect(shiftMonth("2026-09", 0)).toBe("2026-09");
  });

  it("crosses the new year in both directions", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });

  it("makes long jumps", () => {
    expect(shiftMonth("2026-11", 14)).toBe("2028-01");
    expect(shiftMonth("2026-03", -15)).toBe("2024-12");
    expect(shiftMonth("2026-01", -12)).toBe("2025-01");
  });
});

describe("formatMoney", () => {
  it("writes hryvnias with the ₴ sign and groups thousands", () => {
    expect(plain(formatMoney(500))).toBe("500 ₴");
    expect(plain(formatMoney(1500))).toBe("1 500 ₴");
    expect(plain(formatMoney(2000))).toBe("2 000 ₴");
  });

  it("shows kopiykas only when there are some, and no floating-point dust", () => {
    expect(plain(formatMoney(99.5))).toBe("99,5 ₴");
    expect(plain(formatMoney(3 * 33.33))).toBe("99,99 ₴");
    expect(plain(formatMoney(0.1 + 0.2))).toBe("0,3 ₴");
  });
});

describe("formatPaymentList", () => {
  const summary: MonthlyPlayersSummary = {
    month: "2026-11",
    gamesCount: 2,
    players: [player("Іван Другий", 1), player("Олена Перша", 2, { username: "olena" }), player("Петро Третій", 1, { contact: "@petro_viber" })],
    firstTimers: [],
  };

  it("lists everyone with their games and the fee, and the total", () => {
    expect(plain(formatPaymentList(summary, 500))).toBe(
      [
        "Учасники за листопад 2026: 3 учасники, 2 гри",
        "Іван Другий — 1 гра — 500 ₴",
        "Олена Перша @olena — 2 гри — 500 ₴",
        "Петро Третій — 1 гра — 500 ₴",
        "Разом: 1 500 ₴",
      ].join("\n")
    );
  });

  it("puts the @tag right after the name, and only for people who have one", () => {
    const lines = formatPaymentList(summary, 500).split("\n");
    expect(lines[2]).toContain("Олена Перша @olena —");
    expect(lines[1]).not.toContain("@");
    expect(lines[3]).not.toContain("@"); // a profile contact is not a tag
  });

  it("leaves the money out when there is no fee", () => {
    const text = formatPaymentList(summary, null);
    expect(text).not.toContain("₴");
    expect(text).not.toContain("Разом");
    expect(text.split("\n")).toEqual([
      "Учасники за листопад 2026: 3 учасники, 2 гри",
      "Іван Другий — 1 гра",
      "Олена Перша @olena — 2 гри",
      "Петро Третій — 1 гра",
    ]);
  });

  it("asks each person for the fee once, however many games they played", () => {
    const lines = formatPaymentList(summary, 500).split("\n");
    expect(plain(lines[2])).toContain("2 гри — 500 ₴");
    expect(plain(lines[lines.length - 1])).toBe("Разом: 1 500 ₴"); // three people, not four games
  });

  it("totals a fee with kopiykas without dust", () => {
    expect(plain(formatPaymentList(summary, 33.33).split("\n").pop()!)).toBe("Разом: 99,99 ₴");
  });

  it("says nobody pays, not that nobody played, when games were played only by people on their first", () => {
    expect(formatPaymentList({ month: "2026-11", gamesCount: 2, players: [], firstTimers: [] }, 500)).toBe(
      "Учасники за листопад 2026: платити нікому — усі, хто грав, були на першій грі, а вона безкоштовна."
    );
  });

  describe("people on their first game (free)", () => {
    const withNewcomers: MonthlyPlayersSummary = {
      ...summary,
      firstTimers: [player("Анна Нова", 1, { username: "anna_new" }), player("Богдан Новий", 1)],
    };

    it("names them at the very end, under a heading that says they played for the first time", () => {
      expect(plain(formatPaymentList(withNewcomers, 500))).toBe(
        [
          "Учасники за листопад 2026: 3 учасники, 2 гри",
          "Іван Другий — 1 гра — 500 ₴",
          "Олена Перша @olena — 2 гри — 500 ₴",
          "Петро Третій — 1 гра — 500 ₴",
          "Разом: 1 500 ₴",
          "",
          "Грали вперше (безкоштовно):",
          "Анна Нова @anna_new",
          "Богдан Новий",
        ].join("\n")
      );
    });

    it("does not count them in the number of people or in the total", () => {
      const lines = formatPaymentList(withNewcomers, 500).split("\n");
      expect(lines[0]).toContain("3 учасники");
      expect(plain(lines.find((line) => line.startsWith("Разом"))!)).toBe("Разом: 1 500 ₴");
    });

    it("comes after the list also when there is no fee", () => {
      expect(formatPaymentList(withNewcomers, null).split("\n")).toEqual([
        "Учасники за листопад 2026: 3 учасники, 2 гри",
        "Іван Другий — 1 гра",
        "Олена Перша @olena — 2 гри",
        "Петро Третій — 1 гра",
        "",
        "Грали вперше (безкоштовно):",
        "Анна Нова @anna_new",
        "Богдан Новий",
      ]);
    });

    it("is named even when they are the only ones who played", () => {
      const onlyThem: MonthlyPlayersSummary = { month: "2026-11", gamesCount: 1, players: [], firstTimers: [player("Анна Нова", 1)] };
      expect(formatPaymentList(onlyThem, 500)).toBe(
        [
          "Учасники за листопад 2026: платити нікому — усі, хто грав, були на першій грі, а вона безкоштовна.",
          "",
          "Грали вперше (безкоштовно):",
          "Анна Нова",
        ].join("\n")
      );
    });

    it("adds nothing when there are none, or when an older server did not send the list", () => {
      expect(formatPaymentList(summary, 500)).not.toContain("вперше");
      const older: Partial<MonthlyPlayersSummary> = { ...withNewcomers };
      delete older.firstTimers;
      expect(formatPaymentList(older as MonthlyPlayersSummary, 500)).not.toContain("вперше");
    });
  });

  it("says so when nobody played, instead of printing an empty list", () => {
    expect(formatPaymentList({ month: "2026-11", gamesCount: 0, players: [], firstTimers: [] }, 500)).toBe("Учасники за листопад 2026: ніхто не грав.");
  });

  it("agrees with the count for one person and one game", () => {
    const one: MonthlyPlayersSummary = { month: "2026-02", gamesCount: 1, players: [player("Марія", 1)], firstTimers: [] };
    expect(plain(formatPaymentList(one, 500))).toBe("Учасники за лютий 2026: 1 учасник, 1 гра\nМарія — 1 гра — 500 ₴\nРазом: 500 ₴");
  });
});
