import { inspect } from "node:util";
import type { Context } from "aws-lambda";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MonthlyPlayersResponse } from "@ttrpg-club/shared";
import { handler, type ScheduledTask } from "../src/handlers/api";
import type { ReportOutcome } from "../src/handlers/resources/treasurerReport";
import { previousKyivMonth, splitIntoMessages } from "../src/handlers/resources/treasurerReport";
import { earlierGame, poll, user, vote } from "./data";
import { CLUB_CHAT_ID } from "./fakeTelegram";
import { adminToken, call, tokenFor, useBackendFakes } from "./harness";

const { db, telegram } = useBackendFakes();

const TREASURER = 700;
const OTHER_TREASURER = 701;

/** It is 11:00 in Kyiv on 1 October: the moment the schedule fires, and September is the month that has just ended. */
const FIRST_OF_OCTOBER = new Date("2026-10-01T08:00:00.000Z");

/** Seeds a game before everything else in the tests, played by these people (so that none of them is a newcomer). */
function havePlayedBefore(pollId: string, ...ids: number[]) {
  const earlier = earlierGame(pollId, ids);
  db.seed("rating_polls", earlier.poll);
  db.seed("rating_votes", ...earlier.votes);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: FIRST_OF_OCTOBER });
  // A newcomer's first game is free and would leave most of these people out of the list. Everyone here has played
  // before; the tests that are about newcomers say so themselves.
  havePlayedBefore("earlier", 111, 222, 501, 502, 503, 504);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Money and spaces as a reader sees them: non-breaking spaces become plain ones. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

/**
 * September, as the treasurer's page would show it:
 *   p1  Sep 05  run by 111 Марія Майстер   votes: 501 Олена, 502 Іван, 111 (the master herself)
 *   p2  Sep 12  run by 222 Петро Ведучий   votes: 501 Олена, 111 Марія
 *   → Іван 1 game, Марія 2 (ran one, played one), Олена 2, Петро 1 (ran one)
 */
function seedSeptember() {
  db.seed(
    "rating_polls",
    poll("p1", { createdAt: "2026-09-05T10:00:00.000Z", questionText: "Оцінка (D&D: Шахти)", creatorUserId: 111 }),
    poll("p2", {
      createdAt: "2026-09-12T10:00:00.000Z",
      questionText: "Оцінка (Delta Green: Справа)",
      creatorUserId: 222,
      creatorFirstName: "Петро",
      creatorLastName: "Ведучий",
    })
  );
  db.seed(
    "rating_votes",
    vote("p1", 501, 8, { firstName: "Олена", lastName: "Перша", username: "olena" }),
    vote("p1", 502, 10, { firstName: "Іван", lastName: "Другий" }),
    vote("p1", 111, 9, { firstName: "Марія", lastName: "Майстер" }),
    vote("p2", 501, 6, { firstName: "Олена", lastName: "Перша", username: "olena" }),
    vote("p2", 111, 7, { firstName: "Марія", lastName: "Майстер" })
  );
}

const SEPTEMBER_LIST = [
  "Учасники за вересень 2026: 4 учасники, 2 гри",
  "Іван Другий — 1 гра — 500 ₴",
  "Марія Майстер — 2 гри — 500 ₴",
  "Олена Перша @olena — 2 гри — 500 ₴",
  "Петро Ведучий — 1 гра — 500 ₴",
  "Разом: 2 000 ₴",
].join("\n");

function seedTreasurers() {
  db.seed("users", user(TREASURER, { roles: ["player", "treasurer"] }), user(OTHER_TREASURER, { roles: ["player", "treasurer"] }));
}

const context = {} as Context;
/** What the schedule does: invokes the function with its fixed input instead of an HTTP request. */
const runScheduled = (task: Partial<ScheduledTask> = {}) =>
  handler({ task: "monthlyTreasurerReport", ...task }, context, () => undefined) as Promise<ReportOutcome>;

const treasurerToken = () => tokenFor(TREASURER);
const saveSettings = (body: unknown, token?: string) => call("PATCH /treasurer/settings", { body, token });
const sendToMe = (body: unknown, token?: string) => call("POST /treasurer/report/send-to-me", { body, token });
const players = async (token?: string) =>
  call("GET /treasurer/players", { query: { month: "2026-09" }, token: token ?? (await treasurerToken()) });

describe("the fee: what each participant is asked for", () => {
  beforeEach(seedTreasurers);

  it("is 500 until somebody changes it, and comes with the list", async () => {
    expect(((await players()).body as MonthlyPlayersResponse).monthlyFee).toBe(500);
  });

  it("is saved by the treasurer, and the list then comes with the new one", async () => {
    const res = await saveSettings({ monthlyFee: 650 }, await treasurerToken());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ monthlyFee: 650 });
    expect(((await players()).body as MonthlyPlayersResponse).monthlyFee).toBe(650);
  });

  it("is saved for an admin too", async () => {
    expect((await saveSettings({ monthlyFee: 700 }, await adminToken())).status).toBe(200);
    expect(((await players()).body as MonthlyPlayersResponse).monthlyFee).toBe(700);
  });

  it("keeps kopiykas, and rounds anything finer than that", async () => {
    const token = await treasurerToken();
    expect((await saveSettings({ monthlyFee: 99.5 }, token)).body).toEqual({ monthlyFee: 99.5 });
    expect((await saveSettings({ monthlyFee: 99.999 }, token)).body).toEqual({ monthlyFee: 100 });
    expect((await saveSettings({ monthlyFee: 33.333 }, token)).body).toEqual({ monthlyFee: 33.33 });
  });

  it("is not something to save a nothing, a negative or a nonsense number as", async () => {
    const token = await treasurerToken();
    for (const bad of [0, -1, -500, 0.004, 1_000_001, "500", "", null, true, [500], { value: 500 }, undefined]) {
      const res = await saveSettings({ monthlyFee: bad }, token);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await saveSettings({}, token)).status).toBe(400);
    expect((await saveSettings("not json", token)).status).toBe(400);
    expect(((await players()).body as MonthlyPlayersResponse).monthlyFee).toBe(500); // nothing got through
  });

  it("falls back to 500 if the stored value is not a usable fee", async () => {
    for (const stored of [0, -5, "lots", null]) {
      db.seed("settings", { pk: "TREASURER", monthlyFee: stored });
      expect(((await players()).body as MonthlyPlayersResponse).monthlyFee, String(stored)).toBe(500);
    }
  });

  it("is not lost when an admin flips the site-wide anonymising switch, and does not undo it", async () => {
    await saveSettings({ monthlyFee: 650 }, await treasurerToken());
    await call("PATCH /admin/settings/anonymize-toggle", { body: { anonymizeLoggedOutView: false }, token: await adminToken() });
    expect(((await players()).body as MonthlyPlayersResponse).monthlyFee).toBe(650);

    await saveSettings({ monthlyFee: 700 }, await treasurerToken());
    expect(db.rows("settings").find((row) => row.pk === "SETTINGS")).toMatchObject({ anonymizeLoggedOutView: false });
  });

  it("is for the treasurer and the admin only", async () => {
    expect((await saveSettings({ monthlyFee: 650 })).status).toBe(401);
    db.seed("users", user(300), user(111, { roles: ["player", "dm"] }));
    expect((await saveSettings({ monthlyFee: 650 }, await tokenFor(300))).status).toBe(403);
    expect((await saveSettings({ monthlyFee: 650 }, await tokenFor(111))).status).toBe(403);
    expect(((await players()).body as MonthlyPlayersResponse).monthlyFee).toBe(500);
  });
});

describe("POST /treasurer/report/send-to-me", () => {
  beforeEach(() => {
    seedTreasurers();
    seedSeptember();
  });

  it("sends the person asking the list for the month that has just ended", async () => {
    const res = await sendToMe({}, await treasurerToken());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ delivered: true });
    expect(telegram.messagesTo(TREASURER).map(plain)).toEqual([SEPTEMBER_LIST]);
  });

  it("sends a month that was asked for", async () => {
    db.seed("rating_polls", poll("aug", { createdAt: "2026-08-10T10:00:00.000Z", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" }));
    db.seed("rating_votes", vote("aug", 503, 9, { firstName: "Ірина", lastName: "Серпнева" }));

    await sendToMe({ month: "2026-08" }, await treasurerToken());

    expect(plain(telegram.messagesTo(TREASURER)[0])).toBe(
      ["Учасники за серпень 2026: 2 учасники, 1 гра", "Ірина Серпнева — 1 гра — 500 ₴", "Петро Ведучий — 1 гра — 500 ₴", "Разом: 1 000 ₴"].join("\n")
    );
  });

  it("uses the fee that was saved", async () => {
    await saveSettings({ monthlyFee: 650 }, await treasurerToken());
    await sendToMe({}, await treasurerToken());
    const text = plain(telegram.messagesTo(TREASURER)[0]);
    expect(text).toContain("Іван Другий — 1 гра — 650 ₴");
    expect(text).toContain("Разом: 2 600 ₴");
  });

  it("writes to the person who asked, and to nobody else", async () => {
    await sendToMe({}, await treasurerToken());
    expect(telegram.callsTo("sendMessage")).toHaveLength(1);
    expect(telegram.messagesTo(OTHER_TREASURER)).toEqual([]);
    expect(telegram.messagesTo(501)).toEqual([]);
  });

  it("works for an admin, who is written to under their own id", async () => {
    await sendToMe({}, await adminToken());
    expect(telegram.messagesTo(999)).toHaveLength(1);
  });

  it("is plain text: nothing in a name is taken for formatting", async () => {
    db.seed("rating_votes", vote("p1", 504, 8, { firstName: "<b>Хакер</b> *жирний* _курсив_", lastName: "" }));
    await sendToMe({}, await treasurerToken());
    const sent = telegram.callsTo("sendMessage")[0].payload;
    expect(sent).not.toHaveProperty("parse_mode");
    expect(String(sent.text)).toContain("<b>Хакер</b> *жирний* _курсив_");
  });

  it("says it was not delivered when the bot may not write to them — they never pressed Start", async () => {
    telegram.refuseChat(TREASURER);
    const res = await sendToMe({}, await treasurerToken());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ delivered: false });
  });

  it("is an error, not a 'not delivered', when Telegram itself is failing", async () => {
    telegram.failAlways("sendMessage", "Internal Server Error");
    expect((await sendToMe({}, await treasurerToken())).status).toBe(502);
  });

  it("is closed to anyone who is not the treasurer or an admin, and sends nothing", async () => {
    db.seed("users", user(300), user(111, { roles: ["player", "dm"] }));
    expect((await sendToMe({})).status).toBe(401);
    expect((await sendToMe({}, await tokenFor(300))).status).toBe(403);
    expect((await sendToMe({}, await tokenFor(111))).status).toBe(403);
    expect(telegram.callsTo("sendMessage")).toEqual([]);
  });

  it("wants a month that looks like one", async () => {
    const token = await treasurerToken();
    for (const bad of ["2026-13", "2026-9", "вересень", "", null, 202609, ["2026-09"]]) {
      expect((await sendToMe({ month: bad }, token)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(telegram.callsTo("sendMessage")).toEqual([]);
  });

  it("does not put the people's names into the logs", async () => {
    const logged: string[] = [];
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void logged.push(args.map((arg) => inspect(arg, { depth: 6 })).join(" ")));
    }
    telegram.failAlways("sendMessage", "Internal Server Error");
    await sendToMe({}, await treasurerToken());
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toMatch(/Олена|Іван|Петро|Марія/);
  });
});

describe("the end-of-month run", () => {
  beforeEach(() => {
    seedTreasurers();
    seedSeptember();
  });

  it("sends the month's list to every treasurer", async () => {
    const outcome = await runScheduled();

    expect(telegram.messagesTo(TREASURER).map(plain)).toEqual([SEPTEMBER_LIST]);
    expect(telegram.messagesTo(OTHER_TREASURER).map(plain)).toEqual([SEPTEMBER_LIST]);
    expect(outcome).toEqual({ month: "2026-09", status: "sent", delivered: 2, notStarted: [], failed: 0 });
  });

  it("sends only to people who have the treasurer role — not players, masters, or the people on the list", async () => {
    db.seed(
      "users",
      user(300),
      user(111, { roles: ["player", "dm"] }),
      user(501, { roles: ["player"] }),
      user(222, { roles: ["player", "dm", "admin"] }), // an admin role in the table is not the allowlist, and is not a treasurer
      user(703, { roles: ["treasurer"] }) // the role alone, without "player", still counts
    );
    await runScheduled();

    const recipients = telegram.callsTo("sendMessage").map((c) => c.payload.chat_id).sort();
    expect(recipients).toEqual([TREASURER, OTHER_TREASURER, 703]);
  });

  it("is a private message to each person, not a post in the club chat", async () => {
    await runScheduled();
    expect(telegram.callsTo("sendMessage").every((c) => Number(c.payload.chat_id) > 0)).toBe(true);
    expect(telegram.callsTo("sendMessage").some((c) => c.payload.chat_id === CLUB_CHAT_ID)).toBe(false);
  });

  it("uses the fee the treasurer has set", async () => {
    await saveSettings({ monthlyFee: 300 }, await treasurerToken());
    await runScheduled();
    const text = plain(telegram.messagesTo(TREASURER)[0]);
    expect(text).toContain("Іван Другий — 1 гра — 300 ₴");
    expect(text).toContain("Разом: 1 200 ₴");
  });

  it("says so when nobody played that month", async () => {
    await runScheduled({ month: "2026-05" });
    expect(telegram.messagesTo(TREASURER)).toEqual(["Учасники за травень 2026: ніхто не грав."]);
  });

  it("leaves out a newcomer's first game: they are not in the message, nor in the total", async () => {
    // September is seeded for every test here. 801 plays their first game ever in September, 502 (Іван) has played before.
    db.seed("rating_polls", poll("new", { createdAt: "2026-09-20T10:00:00.000Z", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" }));
    db.seed("rating_votes", vote("new", 801, 8, { firstName: "Новачок", lastName: "Перший" }));

    await runScheduled();

    const lines = plain(telegram.messagesTo(TREASURER)[0]).split("\n");
    expect(lines[0]).toBe("Учасники за вересень 2026: 4 учасники, 3 гри"); // the game still counts, its newcomer does not pay
    // The newcomer is not among those who pay, nor in the total, but is named at the very end, as having played for the first time.
    expect(lines.slice(1, 5).join("\n")).not.toContain("Новачок");
    expect(lines.slice(5)).toEqual(["Разом: 2 000 ₴", "", "Грали вперше (безкоштовно):", "Новачок Перший"]);
  });

  it("says nobody pays, rather than that nobody played, when only newcomers on their first game did", async () => {
    // July: one game, run and played by people who have never taken part in another.
    db.seed("rating_polls", poll("only-new", { createdAt: "2026-07-20T10:00:00.000Z", creatorUserId: 901, creatorFirstName: "Нова", creatorLastName: "Ведуча" }));
    db.seed("rating_votes", vote("only-new", 801, 8));

    await runScheduled({ month: "2026-07" });

    expect(telegram.messagesTo(TREASURER)).toEqual([
      [
        "Учасники за липень 2026: платити нікому — усі, хто грав, були на першій грі, а вона безкоштовна.",
        "",
        "Грали вперше (безкоштовно):",
        "Гравець801 Тестовий",
        "Нова Ведуча",
      ].join("\n"),
    ]);
  });

  it("does nothing when nobody has the treasurer role", async () => {
    db.seed("users", user(TREASURER, { roles: ["player"] }), user(OTHER_TREASURER, { roles: ["player", "dm"] }));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const outcome = await runScheduled();

    expect(outcome.status).toBe("no-recipients");
    expect(telegram.callsTo("sendMessage")).toEqual([]);
    expect(db.rows("settings").find((row) => row.pk === "TREASURER_REPORT")).toBeUndefined(); // so it runs when somebody has the role
  });

  describe("which month", () => {
    const monthSentOn = async (now: string) => {
      vi.setSystemTime(new Date(now));
      return (await runScheduled({ force: true })).month; // forced: the marker of an earlier run in this test does not count
    };

    it("is the one that has just ended, by the calendar in Kyiv", async () => {
      expect(previousKyivMonth(new Date("2026-10-01T08:00:00.000Z"))).toBe("2026-09");
      expect(previousKyivMonth(new Date("2026-01-01T08:00:00.000Z"))).toBe("2025-12");
    });

    it("goes by Kyiv's midnight, not UTC's", async () => {
      // 20:59 UTC on 30 Sep is 23:59 in Kyiv (UTC+3): still September, so the month just ended is August.
      expect(await monthSentOn("2026-09-30T20:59:59.000Z")).toBe("2026-08");
      // 21:00 UTC is already 00:00 on 1 October in Kyiv.
      expect(await monthSentOn("2026-09-30T21:00:00.000Z")).toBe("2026-09");
      // Winter (UTC+2): the new month starts at 22:00 UTC.
      expect(await monthSentOn("2026-12-31T21:59:59.000Z")).toBe("2026-11");
      expect(await monthSentOn("2026-12-31T22:00:00.000Z")).toBe("2026-12");
    });

    it("can be named by hand, to run a month again", async () => {
      expect((await runScheduled({ month: "2026-08" })).month).toBe("2026-08");
    });

    it("must look like a month when it is named by hand", async () => {
      await expect(runScheduled({ month: "september" })).rejects.toThrow(/month must look like/);
      expect(telegram.callsTo("sendMessage")).toEqual([]);
    });
  });

  describe("not twice", () => {
    it("skips a month that was already sent, whoever triggers it", async () => {
      await runScheduled();
      telegram.calls = [];

      const second = await runScheduled();

      expect(second.status).toBe("already-sent");
      expect(telegram.callsTo("sendMessage")).toEqual([]);
    });

    it("sends again when told to, for a manual re-run", async () => {
      await runScheduled();
      telegram.calls = [];
      await runScheduled({ force: true });
      expect(telegram.callsTo("sendMessage")).toHaveLength(2);
    });

    it("treats the next month as a new one", async () => {
      await runScheduled();
      telegram.calls = [];
      vi.setSystemTime(new Date("2026-11-01T08:00:00.000Z"));
      expect((await runScheduled()).month).toBe("2026-10");
      expect(telegram.callsTo("sendMessage")).toHaveLength(2);
    });

    it("only counts a bare 'force: true' — a string or a 1 is not it", async () => {
      await runScheduled();
      telegram.calls = [];
      await runScheduled({ force: "yes" as unknown as boolean });
      expect(telegram.callsTo("sendMessage")).toEqual([]);
    });
  });

  describe("when Telegram will not deliver", () => {
    beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));

    it("still sends to the others when one treasurer never pressed Start, and says who", async () => {
      telegram.refuseChat(OTHER_TREASURER);
      vi.spyOn(console, "log").mockImplementation(() => undefined);

      const outcome = await runScheduled();

      expect(outcome).toMatchObject({ status: "sent", delivered: 1, notStarted: [OTHER_TREASURER], failed: 0 });
      expect(telegram.messagesTo(TREASURER)).toHaveLength(1);
    });

    it("counts the month as sent when nobody could be written to — a retry would only repeat that", async () => {
      telegram.refuseChat(TREASURER);
      telegram.refuseChat(OTHER_TREASURER);
      vi.spyOn(console, "log").mockImplementation(() => undefined);

      const outcome = await runScheduled();

      expect(outcome).toMatchObject({ delivered: 0, notStarted: [TREASURER, OTHER_TREASURER] });
      expect(db.rows("settings").find((row) => row.pk === "TREASURER_REPORT")).toMatchObject({ sentFor: "2026-09" });
    });

    it("fails loudly, so the schedule's retry runs it again, when Telegram is down for everyone", async () => {
      telegram.failAlways("sendMessage");
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      vi.spyOn(console, "log").mockImplementation(() => undefined);

      await expect(runScheduled()).rejects.toThrow(/reached nobody/);

      // …and the month is not marked as sent, so the retry really does send it.
      expect(db.rows("settings").find((row) => row.pk === "TREASURER_REPORT")).toBeUndefined();
    });

    it("does not fail, or send twice to the one who got it, when Telegram is down for only some", async () => {
      // Only the second treasurer's messages fail: a hiccup for them alone.
      const original = globalThis.fetch;
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { chat_id?: number };
        if (body.chat_id === OTHER_TREASURER) return Promise.reject(new Error("socket hang up"));
        return original(url, init);
      });
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      vi.spyOn(console, "log").mockImplementation(() => undefined);

      const outcome = await runScheduled();

      expect(outcome).toMatchObject({ delivered: 1, failed: 1 });
      expect(db.rows("settings").find((row) => row.pk === "TREASURER_REPORT")).toMatchObject({ sentFor: "2026-09" });
    });

    it("does not put the people's names into the logs", async () => {
      const logged: string[] = [];
      for (const method of ["log", "warn", "error"] as const) {
        vi.spyOn(console, method).mockImplementation((...args) => void logged.push(args.map((arg) => inspect(arg, { depth: 6 })).join(" ")));
      }
      telegram.refuseChat(TREASURER);
      telegram.failAlways("sendMessage", "Internal Server Error");
      await runScheduled().catch(() => undefined);
      expect(logged.length).toBeGreaterThan(0);
      expect(logged.join("\n")).not.toMatch(/Олена|Іван|Петро|Марія/);
    });
  });

  describe("a long list", () => {
    /** 120 players in one game, with names long enough that the list cannot fit in one Telegram message. */
    function seedCrowd() {
      havePlayedBefore("earlier-crowd", ...Array.from({ length: 120 }, (_, i) => 1000 + i));
      db.seed("rating_polls", poll("big", { createdAt: "2026-09-20T10:00:00.000Z", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" }));
      db.seed(
        "rating_votes",
        ...Array.from({ length: 120 }, (_, i) =>
          vote("big", 1000 + i, 8, { firstName: `Учасник${String(i).padStart(3, "0")}`, lastName: "Дуже-Довге-Прізвище-Для-Перевірки", username: `user_${i}` })
        )
      );
    }

    it("goes in several messages, each within Telegram's limit", async () => {
      seedCrowd();
      await runScheduled();
      const sent = telegram.messagesTo(TREASURER);
      expect(sent.length).toBeGreaterThan(1);
      for (const message of sent) expect(message.length).toBeLessThanOrEqual(4096);
    });

    it("keeps the title first and the total last, and everyone in between exactly once", async () => {
      seedCrowd();
      await runScheduled();
      const sent = telegram.messagesTo(TREASURER);
      const lines = sent.join("\n").split("\n");

      expect(lines[0]).toMatch(/^Учасники за вересень 2026: 124 учасники?/);
      expect(plain(lines[lines.length - 1])).toBe("Разом: 62 000 ₴");
      for (let i = 0; i < 120; i += 1) {
        expect(lines.filter((line) => line.startsWith(`Учасник${String(i).padStart(3, "0")} `))).toHaveLength(1);
      }
    });

    it("never cuts a person's line in two", async () => {
      seedCrowd();
      await runScheduled();
      for (const message of telegram.messagesTo(TREASURER)) {
        for (const line of message.split("\n").slice(1)) {
          expect(line).toMatch(/ — \d+ (гра|гри|ігор)( — [\d\s\u00a0]+₴)?$|^Разом: /);
        }
      }
    });
  });
});

describe("splitIntoMessages", () => {
  it("leaves a short text as one message", () => {
    expect(splitIntoMessages("a\nb\nc")).toEqual(["a\nb\nc"]);
  });

  it("cuts between lines once a message is full", () => {
    expect(splitIntoMessages("aaaa\nbbbb\ncccc", 9)).toEqual(["aaaa\nbbbb", "cccc"]);
    expect(splitIntoMessages("aaaa\nbbbb\ncccc", 8)).toEqual(["aaaa", "bbbb", "cccc"]);
  });

  it("keeps every line, in order", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `рядок ${i}`);
    expect(splitIntoMessages(lines.join("\n"), 40).join("\n").split("\n")).toEqual(lines);
  });

  it("gives an over-long single line a message of its own rather than losing it", () => {
    expect(splitIntoMessages("short\n" + "x".repeat(20) + "\nshort", 10)).toEqual(["short", "x".repeat(20), "short"]);
  });

  it("gives nothing for nothing", () => {
    expect(splitIntoMessages("")).toEqual([]);
  });
});

describe("the schedule's input cannot be sent over HTTP", () => {
  it("is only the one task by its exact name — an event with another `task` is an ordinary request", async () => {
    seedTreasurers();
    seedSeptember();
    const event = { routeKey: "GET /health", headers: {}, task: "somethingElse" };

    const result = (await handler(event as never, context, () => undefined)) as { statusCode: number };

    expect(result.statusCode).toBe(200);
    expect(telegram.callsTo("sendMessage")).toEqual([]);
  });

  it("is not taken for the schedule when a request carries the same words anywhere in it", async () => {
    seedTreasurers();
    seedSeptember();
    const task = "monthlyTreasurerReport";

    // Everything a caller controls — the query, the body, a header — lives under the request's own fields.
    const res = await call("GET /health", { query: { task }, body: { task, force: true }, token: await treasurerToken() });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(telegram.callsTo("sendMessage")).toEqual([]);
  });
});
