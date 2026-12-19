import { describe, expect, it, vi } from "vitest";
import type { PublicGameDetail, TelegramGameSummary } from "@ttrpg-club/shared";
import { comment, gm, poll, system, vote } from "./data";
import { adminToken, call, tokenFor, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

const NICKNAME = /^[A-Z][a-z]+ [A-Z][a-z]+$/;

/**
 * Four games across three months, shaped so every filter and sort has something to tell apart:
 *   p1  Jul 01  D&D           GM Марія   votes 8,10   → 9
 *   p2  Aug 05  Delta Green   GM Петро   vote  6      → 6
 *   p3  Sep 10  Mörk Borg     GM Марія   votes 7,9,8  → 8
 *   p4  Sep 20  D&D           no GM      no votes     → unrated
 */
function seedLog() {
  db.seed(
    "game_systems",
    system("s-dnd", "D&D"),
    system("s-dg", "Delta Green"),
    system("s-mb", "Mork Borg")
  );
  db.seed(
    "rating_polls",
    poll("p1", { createdAt: "2026-07-01T10:00:00.000Z", questionText: "Оцінка (D&D: Шахти)", creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }),
    poll("p2", { createdAt: "2026-08-05T10:00:00.000Z", questionText: "Оцінка (Delta Green: Справа)", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" }),
    poll("p3", { createdAt: "2026-09-10T10:00:00.000Z", questionText: "Оцінка (Mörk Borg: Чума)", creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }),
    {
      pollId: "p4",
      createdAt: "2026-09-20T10:00:00.000Z",
      questionText: "Оцінка (D&D: Дракон)",
    }
  );
  db.seed(
    "rating_votes",
    vote("p1", 501, 8), vote("p1", 502, 10),
    vote("p2", 501, 6),
    vote("p3", 501, 7), vote("p3", 502, 9), vote("p3", 503, 8)
  );
}

const log = (query: Record<string, string> = {}, token?: string) => call("GET /game-log", { query, token });
const ids = (res: { body: { games: TelegramGameSummary[] } }) => res.body.games.map((g) => g.pollId);

describe("GET /game-log — the list", () => {
  it("lists every game newest first, with its GM, player count and average", async () => {
    seedLog();
    const res = await log();

    expect(res.status).toBe(200);
    expect(ids(res)).toEqual(["p4", "p3", "p2", "p1"]);
    const byId = Object.fromEntries(res.body.games.map((g: TelegramGameSummary) => [g.pollId, g]));
    expect(byId.p1).toMatchObject({ gmDisplayName: "Марія Майстер", gmUserId: "111", playerCount: 2, averageScore: 9 });
    expect(byId.p3).toMatchObject({ playerCount: 3, averageScore: 8 });
    expect(byId.p4).toMatchObject({ gmDisplayName: "—", playerCount: 0, averageScore: null });
    // The public log is nobody's "my games": no personal rating, whoever asks.
    expect(res.body.games.every((g: TelegramGameSummary) => g.myRating === null)).toBe(true);
  });

  it("counts games per month across the whole filtered set, oldest month first", async () => {
    seedLog();
    const res = await log({ limit: "1" });
    expect(res.body.gamesPerMonth).toEqual([
      { month: "2026-07", count: 1 },
      { month: "2026-08", count: 1 },
      { month: "2026-09", count: 2 },
    ]);
  });

  it("returns an empty list, not an error, for an empty club", async () => {
    const res = await log();
    expect(res.body).toEqual({ games: [], hasMore: false, gamesPerMonth: [] });
  });

  it("follows the Scan's pages to the end", async () => {
    seedLog();
    db.pageSize = 2;
    expect(ids(await log())).toHaveLength(4);
  });

  describe("paging", () => {
    it("serves a page at a time and says whether more is left", async () => {
      seedLog();
      const first = await log({ limit: "3" });
      expect(ids(first)).toEqual(["p4", "p3", "p2"]);
      expect(first.body.hasMore).toBe(true);

      const second = await log({ limit: "3", offset: "3" });
      expect(ids(second)).toEqual(["p1"]);
      expect(second.body.hasMore).toBe(false);
    });

    it("defaults to 15 games a page", async () => {
      db.seed("rating_polls", ...Array.from({ length: 20 }, (_, i) => poll(`p${i}`, { createdAt: `2026-09-${String(i + 1).padStart(2, "0")}T10:00:00.000Z` })));
      const res = await log();
      expect(res.body.games).toHaveLength(15);
      expect(res.body.hasMore).toBe(true);
    });

    it("caps a page at 100 whatever the client asks for", async () => {
      db.seed("rating_polls", ...Array.from({ length: 120 }, (_, i) => poll(`p${i}`)));
      expect((await log({ limit: "1000" })).body.games).toHaveLength(100);
    });

    it.each([["0"], ["-5"], ["abc"], [""]])("falls back to the default for limit=%j", async (limit) => {
      db.seed("rating_polls", ...Array.from({ length: 20 }, (_, i) => poll(`p${i}`)));
      expect((await log({ limit })).body.games).toHaveLength(15);
    });

    it.each([["-3"], ["abc"]])("treats offset=%j as the start", async (offset) => {
      seedLog();
      expect(ids(await log({ offset }))).toHaveLength(4);
    });
  });

  describe("filters", () => {
    it("keeps games within from/to, both ends inclusive", async () => {
      seedLog();
      expect(ids(await log({ from: "2026-08-05", to: "2026-09-10" }))).toEqual(["p3", "p2"]);
      expect(ids(await log({ from: "2026-09-11" }))).toEqual(["p4"]);
      expect(ids(await log({ to: "2026-07-31" }))).toEqual(["p1"]);
    });

    it("keeps one GM's games", async () => {
      seedLog();
      expect(ids(await log({ gmUserId: "111" }))).toEqual(["p3", "p1"]);
    });

    it("splits games with and without a GM", async () => {
      seedLog();
      expect(ids(await log({ hasGm: "false" }))).toEqual(["p4"]);
      expect(ids(await log({ hasGm: "true" }))).toEqual(["p3", "p2", "p1"]);
    });

    it("keeps one system's games, matching by name, alias and spelling variants", async () => {
      seedLog();
      expect(ids(await log({ systemId: "s-dnd" }))).toEqual(["p4", "p1"]);
      expect(ids(await log({ systemId: "s-mb" }))).toEqual(["p3"]); // "Mörk" finds "Mork"
    });

    it("keeps games within a score range, leaving out unrated ones", async () => {
      seedLog();
      expect(ids(await log({ minScore: "8" }))).toEqual(["p3", "p1"]);
      expect(ids(await log({ maxScore: "6" }))).toEqual(["p2"]);
      expect(ids(await log({ minScore: "6", maxScore: "8" }))).toEqual(["p3", "p2"]);
    });

    it("combines filters", async () => {
      seedLog();
      expect(ids(await log({ gmUserId: "111", from: "2026-08-01", minScore: "8" }))).toEqual(["p3"]);
    });

    it("ignores a score bound that is not a number", async () => {
      seedLog();
      expect(ids(await log({ minScore: "high" }))).toHaveLength(4);
    });
  });

  describe("title search (q)", () => {
    it("finds a game by a word in its title", async () => {
      seedLog();
      expect(ids(await log({ q: "дракон" }))).toEqual(["p4"]);
    });

    it("ignores case, punctuation and diacritics", async () => {
      seedLog();
      expect(ids(await log({ q: "MORK borg" }))).toEqual(["p3"]);
      expect(ids(await log({ q: "d&d!" }))).toEqual(["p4", "p1"]);
    });

    it("needs every word, in any order", async () => {
      seedLog();
      expect(ids(await log({ q: "чума mork" }))).toEqual(["p3"]);
      expect(ids(await log({ q: "чума шахти" }))).toEqual([]);
    });

    it("searches the title people see — the «Оцінка (…)» wrapper does not count", async () => {
      seedLog();
      expect(ids(await log({ q: "оцінка" }))).toEqual([]);
    });

    it("treats a blank search as no search", async () => {
      seedLog();
      expect(ids(await log({ q: "   " }))).toHaveLength(4);
    });
  });

  describe("sorting", () => {
    it("sorts by date either way", async () => {
      seedLog();
      expect(ids(await log({ sortBy: "date", sortDir: "asc" }))).toEqual(["p1", "p2", "p3", "p4"]);
      expect(ids(await log({ sortBy: "date", sortDir: "desc" }))).toEqual(["p4", "p3", "p2", "p1"]);
    });

    it("sorts by score, with unrated games last in both directions", async () => {
      seedLog();
      expect(ids(await log({ sortBy: "score", sortDir: "desc" }))).toEqual(["p1", "p3", "p2", "p4"]);
      expect(ids(await log({ sortBy: "score", sortDir: "asc" }))).toEqual(["p2", "p3", "p1", "p4"]);
    });

    it("sorts by GM name, with game-less games last", async () => {
      seedLog();
      const asc = ids(await log({ sortBy: "gm", sortDir: "asc" }));
      expect(new Set(asc.slice(0, 2))).toEqual(new Set(["p1", "p3"])); // Марія
      expect(asc.slice(2)).toEqual(["p2", "p4"]);                        // Петро, then no GM
      expect(ids(await log({ sortBy: "gm", sortDir: "desc" })).at(-1)).toBe("p4");
    });

    it("sorts by system name, with unmatched games last", async () => {
      seedLog();
      db.seed("rating_polls", poll("p5", { createdAt: "2026-09-25T10:00:00.000Z", questionText: "Оцінка (Невідома: гра)" }));
      const asc = ids(await log({ sortBy: "system", sortDir: "asc" }));
      expect(asc.at(-1)).toBe("p5");
      expect(asc.slice(0, 4).sort()).toEqual(["p1", "p2", "p3", "p4"]);
      expect(ids(await log({ sortBy: "system", sortDir: "desc" })).at(-1)).toBe("p5");
    });

    it("falls back to newest first for a sort it does not know", async () => {
      seedLog();
      expect(ids(await log({ sortBy: "bogus" }))).toEqual(["p4", "p3", "p2", "p1"]);
    });
  });

  describe("how much work a request costs (performance guard)", () => {
    const voteQueries = () => db.count("Query", "rating_votes");

    it("reads the votes of the requested page only when the order does not depend on score", async () => {
      seedLog();
      await log({ limit: "2" });
      expect(voteQueries()).toBe(2);
    });

    it("still returns the page's scores and player counts in that cheaper mode", async () => {
      seedLog();
      const res = await log({ limit: "2", offset: "1" }); // p3, p2
      expect(res.body.games.map((g: TelegramGameSummary) => [g.pollId, g.playerCount, g.averageScore])).toEqual([
        ["p3", 3, 8],
        ["p2", 1, 6],
      ]);
    });

    it("reads every game's votes when sorting or filtering by score — in one Scan, not a Query per game", async () => {
      seedLog();
      await log({ sortBy: "score" });
      expect(voteQueries()).toBe(0);
      expect(db.count("Scan", "rating_votes")).toBe(1);
      db.calls = [];
      await log({ minScore: "7" });
      expect(db.count("Scan", "rating_votes")).toBe(0); // the minute's votes are reused
    });

    it("does not read the systems table unless the request needs it", async () => {
      seedLog();
      await log();
      expect(db.count("Scan", "game_systems")).toBe(0);
      await log({ sortBy: "system" });
      expect(db.count("Scan", "game_systems")).toBe(1);
    });

    it("gives the same games in the same order in both modes", async () => {
      seedLog();
      const cheap = await log({ sortBy: "date" });
      const full = await log({ sortBy: "date", minScore: "0" }); // forces the all-votes path
      const withoutUnrated = full.body.games.map((g: TelegramGameSummary) => g.pollId);
      expect(ids(cheap).filter((id) => id !== "p4")).toEqual(withoutUnrated);
      expect(full.body.games).toEqual(cheap.body.games.filter((g: TelegramGameSummary) => g.pollId !== "p4"));
    });
  });
});

describe("GET /game-log/{pollId} — one game", () => {
  const detail = (pollId: string, token?: string) => call("GET /game-log/{pollId}", { params: { pollId }, token });

  function seedGame() {
    db.seed("rating_polls", poll("p1", { creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }));
    db.seed(
      "rating_votes",
      vote("p1", 501, 7, { firstName: "Олена", lastName: "Перша" }),
      vote("p1", 502, 10, { firstName: "Іван", lastName: "", username: "ivan" }),
      vote("p1", 503, 9, { firstName: "Софія", lastName: "Третя" })
    );
  }

  it("404s an unknown game", async () => {
    expect((await detail("nope")).status).toBe(404);
  });

  it("lists the voters best rating first", async () => {
    seedGame();
    const { body } = (await detail("p1", await tokenFor(300))) as { body: { game: PublicGameDetail } };
    expect(body.game.voters.map((v) => v.rating)).toEqual([10, 9, 7]);
    expect(body.game).toMatchObject({ pollId: "p1", playerCount: 3, gmDisplayName: "Марія Майстер" });
  });

  it("shows a logged-in member the voters' real names", async () => {
    seedGame();
    const names = (await detail("p1", await tokenFor(300))).body.game.voters.map((v: { displayName: string }) => v.displayName);
    expect(names).toEqual(["Іван (@ivan)", "Софія Третя", "Олена Перша"]);
  });

  it("shows a guest nicknames — but never hides the GM", async () => {
    seedGame();
    const { game } = (await detail("p1")).body;
    for (const voter of game.voters) expect(voter.displayName).toMatch(NICKNAME);
    expect(JSON.stringify(game.voters)).not.toMatch(/Олена|Іван|Софія/);
    expect(game.gmDisplayName).toBe("Марія Майстер");
  });

  it("never includes a voter's Telegram id", async () => {
    seedGame();
    for (const token of [undefined, await tokenFor(300)]) {
      const { game } = (await detail("p1", token)).body;
      for (const voter of game.voters) expect(Object.keys(voter).sort()).toEqual(["answeredAt", "displayName", "rating"]);
    }
  });
});

describe("PATCH /admin/game-log/{pollId} — fix a title or a GM", () => {
  const patch = (body: unknown, token?: string, pollId = "p1") =>
    call("PATCH /admin/game-log/{pollId}", { params: { pollId }, body, token });
  const stored = () => db.row<Record<string, unknown>>("rating_polls", { pollId: "p1" })!;

  it("is for admins only", async () => {
    db.seed("rating_polls", poll("p1"));
    expect((await patch({ questionText: "x" })).status).toBe(401);
    expect((await patch({ questionText: "x" }, await tokenFor(300))).status).toBe(403);
    expect((await patch({ questionText: "x" }, await adminToken(), "nope")).status).toBe(404);
  });

  it("retitles a game, trimming and capping the title", async () => {
    db.seed("rating_polls", poll("p1"));
    const token = await adminToken();
    await patch({ questionText: "  Оцінка (D&D: Виправлено)  " }, token);
    expect(stored().questionText).toBe("Оцінка (D&D: Виправлено)");
    await patch({ questionText: "я".repeat(500) }, token);
    expect(String(stored().questionText)).toHaveLength(200);
  });

  it("refuses an empty title", async () => {
    db.seed("rating_polls", poll("p1", { questionText: "Оцінка (D&D: Шахти)" }));
    expect((await patch({ questionText: "   " }, await adminToken())).status).toBe(400);
    expect(stored().questionText).toBe("Оцінка (D&D: Шахти)");
  });

  it("sets the GM from the users table, replacing the poll's copy of the name", async () => {
    db.seed("users", gm(222, { firstName: "Петро", lastName: "Ведучий" }));
    db.seed("rating_polls", poll("p1", { creatorUsername: "marichka" }));

    const res = await patch({ gmUserId: "222" }, await adminToken());

    expect(res.status).toBe(200);
    expect(res.body.game.gmDisplayName).toBe("Петро Ведучий");
    expect(stored()).toMatchObject({ creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" });
    expect(stored()).not.toHaveProperty("creatorUsername");
  });

  it("clears the GM entirely with null", async () => {
    db.seed("rating_polls", poll("p1"));
    await patch({ gmUserId: null }, await adminToken());
    for (const field of ["creatorUserId", "creatorFirstName", "creatorLastName", "creatorUsername"]) {
      expect(stored()).not.toHaveProperty(field);
    }
  });

  it("404s a GM who is not a user", async () => {
    db.seed("rating_polls", poll("p1"));
    expect((await patch({ gmUserId: "404" }, await adminToken())).status).toBe(404);
  });

  it("is a 400, not a crash, for a title or GM id of the wrong type", async () => {
    db.seed("rating_polls", poll("p1"));
    const token = await adminToken();
    expect((await patch({ questionText: 5 }, token)).status).toBe(400);
    expect((await patch({ gmUserId: 222 }, token)).status).toBe(400);
    expect((await patch({ gmUserId: ["222"] }, token)).status).toBe(400);
  });

  it("leaves the votes alone", async () => {
    db.seed("rating_polls", poll("p1"));
    db.seed("rating_votes", vote("p1", 501, 8));
    await patch({ questionText: "Оцінка (D&D: Нова)" }, await adminToken());
    expect(db.rows("rating_votes")).toHaveLength(1);
  });
});

describe("DELETE /admin/game-log/{pollId}", () => {
  const remove = (pollId: string, token?: string) => call("DELETE /admin/game-log/{pollId}", { params: { pollId }, token });

  function seedTwoGames() {
    db.seed("rating_polls", poll("p1"), poll("p2"));
    db.seed("rating_votes", vote("p1", 501, 8), vote("p1", 502, 9), vote("p2", 501, 7));
    db.seed(
      "feedback",
      { pollId: "p1", feedbackId: "f1", telegramUserId: 501 },
      { pollId: "p2", feedbackId: "f2", telegramUserId: 501 }
    );
    db.seed("game_comments", comment("p1", "c1"), comment("p1", "c2"), comment("p2", "c3"));
  }

  it("is for admins only, and 404s an unknown game", async () => {
    seedTwoGames();
    expect((await remove("p1")).status).toBe(401);
    expect((await remove("p1", await tokenFor(300))).status).toBe(403);
    expect((await remove("nope", await adminToken())).status).toBe(404);
    expect(db.rows("rating_polls")).toHaveLength(2);
  });

  it("removes the game with its votes, feedback and comments — and nothing of any other game", async () => {
    seedTwoGames();

    expect((await remove("p1", await adminToken())).status).toBe(204);

    expect(db.rows<{ pollId: string }>("rating_polls").map((p) => p.pollId)).toEqual(["p2"]);
    expect(db.rows<{ pollId: string }>("rating_votes").map((v) => v.pollId)).toEqual(["p2"]);
    expect(db.rows<{ pollId: string }>("feedback").map((f) => f.pollId)).toEqual(["p2"]);
    expect(db.rows<{ pollId: string }>("game_comments").map((c) => c.pollId)).toEqual(["p2"]);
  });

  it("leaves players' XP, levels and achievements alone", async () => {
    seedTwoGames();
    db.seed("player_level", { telegramUserId: 501, level: 2, currentXp: 30 });
    db.seed("xp_ledger", { telegramUserId: 501, sourceId: "p1", xp: 10 });
    db.seed("achievements", { telegramUserId: 501, achievementId: "games_played_1" });

    await remove("p1", await adminToken());

    expect(db.rows("player_level")).toHaveLength(1);
    expect(db.rows("xp_ledger")).toHaveLength(1);
    expect(db.rows("achievements")).toHaveLength(1);
  });

  it("deletes the game row last, so a failure halfway can simply be repeated", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    seedTwoGames();
    db.failOn((c) => c.kind === "Delete" && c.table === "game_comments");

    const failed = await remove("p1", await adminToken());

    expect(failed.status).toBe(500);
    expect(db.rows<{ pollId: string }>("rating_polls").map((p) => p.pollId)).toContain("p1"); // still listed

    expect((await remove("p1", await adminToken())).status).toBe(204); // the retry finishes the job
    expect(db.rows<{ pollId: string }>("rating_polls").map((p) => p.pollId)).toEqual(["p2"]);
    expect(db.rows<{ pollId: string }>("game_comments").map((c) => c.pollId)).toEqual(["p2"]);
  });

  it("works on a game that has nothing hanging off it", async () => {
    db.seed("rating_polls", poll("p1"));
    expect((await remove("p1", await adminToken())).status).toBe(204);
    expect(db.rows("rating_polls")).toEqual([]);
  });

  it("only uses the DynamoDB actions the Lambda is allowed (no batch writes)", async () => {
    seedTwoGames();
    await remove("p1", await adminToken());
    expect(new Set(db.calls.map((c) => c.kind))).toEqual(new Set(["Get", "Query", "Delete"]));
  });
});

describe("the fake database itself refuses what production would", () => {
  it("rejects an UpdateItem — the API Lambda's IAM role has no such permission", async () => {
    const { UpdateCommand } = await import("@aws-sdk/lib-dynamodb");
    await expect(
      db.send(new UpdateCommand({ TableName: "users", Key: { userId: "1" }, UpdateExpression: "SET a = :a" }) as never)
    ).rejects.toThrow(/IAM/);
  });
});
