import { beforeEach, describe, expect, it } from "vitest";
import type { MonthlyPlayersResponse } from "@ttrpg-club/shared";
import { earlierGame, poll, user, vote } from "./data";
import { adminToken, call, tokenFor, useBackendFakes } from "./harness";
import { kyivMonth } from "../src/handlers/resources/treasurer";

const { db } = useBackendFakes();

const TREASURER = 700;

/** Seeds a game before everything else in the tests, played by these people (so that none of them is a newcomer). */
function havePlayedBefore(pollId: string, ...ids: number[]) {
  const earlier = earlierGame(pollId, ids);
  db.seed("rating_polls", earlier.poll);
  db.seed("rating_votes", ...earlier.votes);
}

// The first game is free, which would leave most of the people below out of their month. Everyone here has played
// before, so these tests are about who took part; the free first game has its own tests at the end of the file.
beforeEach(() => havePlayedBefore("earlier", 111, 222, 333, 501, 502, 503, 504));

/** A treasurer who is logged in. */
async function treasurerToken() {
  db.seed("users", user(TREASURER, { roles: ["player", "treasurer"] }));
  return tokenFor(TREASURER);
}

const players = (month: string | undefined, token?: string) =>
  call("GET /treasurer/players", { query: month === undefined ? {} : { month }, token });
const month = async (m: string) => (await players(m, await treasurerToken())).body as MonthlyPlayersResponse;

/**
 *   p1  Sep 05  GM 111 Марія  votes: 501 Олена, 502 Іван, 111 (the GM herself)
 *   p2  Sep 12  GM 222 Петро  votes: 501 Олена, 111 Марія (who plays in somebody else's game)
 *   p3  Aug 10  GM 111 Марія  votes: 503 Ірина      — another month
 *   p4  Sep 20  GM 111 Марія  no votes at all        — nobody played, so nothing to ask for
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
    }),
    poll("p3", { createdAt: "2026-08-10T10:00:00.000Z", creatorUserId: 111 }),
    poll("p4", { createdAt: "2026-09-20T10:00:00.000Z", creatorUserId: 111 })
  );
  db.seed(
    "rating_votes",
    vote("p1", 501, 8, { firstName: "Олена", lastName: "Перша" }),
    vote("p1", 502, 10, { firstName: "Іван", lastName: "Другий" }),
    vote("p1", 111, 9, { firstName: "Марія", lastName: "Майстер" }),
    vote("p2", 501, 6, { firstName: "Олена", lastName: "Перша" }),
    vote("p2", 111, 7, { firstName: "Марія", lastName: "Майстер" }),
    vote("p3", 503, 9, { firstName: "Ірина", lastName: "Серпнева" })
  );
}

describe("GET /treasurer/players — who may ask", () => {
  it("needs a login", async () => {
    expect((await players("2026-09")).status).toBe(401);
  });

  it("is closed to an ordinary member, and to someone with no profile row", async () => {
    db.seed("users", user(300));
    expect((await players("2026-09", await tokenFor(300))).status).toBe(403);
    expect((await players("2026-09", await tokenFor(301))).status).toBe(403);
  });

  it("is closed to a game master — that role is not this one", async () => {
    db.seed("users", user(111, { roles: ["player", "dm"] }));
    expect((await players("2026-09", await tokenFor(111))).status).toBe(403);
  });

  it("is open to the treasurer and to an admin", async () => {
    expect((await players("2026-09", await treasurerToken())).status).toBe(200);
    expect((await players("2026-09", await adminToken())).status).toBe(200);
  });

  it("stops being open the moment the role is taken away", async () => {
    const token = await treasurerToken();
    expect((await players("2026-09", token)).status).toBe(200);

    db.seed("users", user(TREASURER, { roles: ["player"] }));

    expect((await players("2026-09", token)).status).toBe(403);
  });

  it("is not something a shared cache may keep", async () => {
    const res = await players("2026-09", await treasurerToken());
    expect(res.headers["cache-control"] ?? "").not.toMatch(/public/);
  });
});

describe("GET /treasurer/players — the month parameter", () => {
  it("must be there and look like YYYY-MM", async () => {
    const token = await treasurerToken();
    for (const bad of [undefined, "", "2026-13", "2026-00", "2026-9", "09-2026", "2026-09-01", "вересень", "2026-09 "]) {
      expect((await players(bad, token)).status, `month=${JSON.stringify(bad)}`).toBe(400);
    }
  });

  it("gives an empty month as no games and nobody", async () => {
    seedSeptember();
    expect(await month("2025-01")).toEqual({ month: "2025-01", gamesCount: 0, monthlyFee: 500, players: [], firstTimers: [] });
  });
});

describe("GET /treasurer/players — who took part", () => {
  it("lists each person once, with every game they took part in that month", async () => {
    seedSeptember();
    const result = await month("2026-09");

    expect(result.month).toBe("2026-09");
    expect(result.players.map((p) => [p.name, p.games.length])).toEqual([
      ["Іван Другий", 1],
      ["Марія Майстер", 2],
      ["Олена Перша", 2],
      ["Петро Ведучий", 1],
    ]);
    const olena = result.players.find((p) => p.telegramUserId === 501)!;
    expect(olena.games).toEqual([
      { pollId: "p1", title: "D&D: Шахти", playedAt: "2026-09-05T10:00:00.000Z" },
      { pollId: "p2", title: "Delta Green: Справа", playedAt: "2026-09-12T10:00:00.000Z" },
    ]);
  });

  it("does not count a game master's own vote on their game as a second way of taking part in it", async () => {
    seedSeptember();
    const maria = (await month("2026-09")).players.find((p) => p.telegramUserId === 111)!;
    // p1: she ran it (her vote on it adds nothing); p2: she played in Petro's game.
    expect(maria.games).toEqual([
      { pollId: "p1", title: "D&D: Шахти", playedAt: "2026-09-05T10:00:00.000Z", asMaster: true },
      { pollId: "p2", title: "Delta Green: Справа", playedAt: "2026-09-12T10:00:00.000Z" },
    ]);
  });

  it("counts the games that had somebody to ask, not every poll", async () => {
    seedSeptember(); // p1 and p2 have players, p4 has no votes
    expect((await month("2026-09")).gamesCount).toBe(2);
  });

  it("lists a person's games oldest first, whatever order the table hands them over in", async () => {
    db.seed(
      "rating_polls",
      poll("late", { createdAt: "2026-09-25T10:00:00.000Z", questionText: "Оцінка (Пізня)" }),
      poll("early", { createdAt: "2026-09-02T10:00:00.000Z", questionText: "Оцінка (Рання)" }),
      poll("middle", { createdAt: "2026-09-14T10:00:00.000Z", questionText: "Оцінка (Середня)" })
    );
    db.seed("rating_votes", vote("late", 501, 8), vote("early", 501, 8), vote("middle", 501, 8));
    const olena = (await month("2026-09")).players.find((p) => p.telegramUserId === 501)!;
    expect(olena.games.map((g) => g.title)).toEqual(["Рання", "Середня", "Пізня"]);
  });

  it("leaves out other months", async () => {
    seedSeptember();
    expect((await month("2026-08")).players.map((p) => p.name)).toEqual(["Ірина Серпнева", "Марія Майстер"]);
    expect(JSON.stringify(await month("2026-09"))).not.toContain("Ірина");
  });

  it("keeps a game that has only its game master's vote out of the count", async () => {
    db.seed("rating_polls", poll("solo", { createdAt: "2026-09-03T10:00:00.000Z", creatorUserId: 111 }));
    db.seed("rating_votes", vote("solo", 111, 9));
    expect(await month("2026-09")).toEqual({ month: "2026-09", gamesCount: 0, monthlyFee: 500, players: [], firstTimers: [] });
  });

  it("shows the name a person has now: the newest vote wins", async () => {
    db.seed(
      "rating_polls",
      poll("old", { createdAt: "2026-09-02T10:00:00.000Z" }),
      poll("new", { createdAt: "2026-09-20T10:00:00.000Z" })
    );
    db.seed(
      "rating_votes",
      vote("old", 501, 8, { firstName: "Олена", lastName: "Стара", username: "olena_old", answeredAt: "2026-09-02T12:00:00.000Z" }),
      vote("new", 501, 8, { firstName: "Олена", lastName: "Нова", username: "olena_new", answeredAt: "2026-09-20T12:00:00.000Z" })
    );
    const olena = (await month("2026-09")).players.find((p) => p.telegramUserId === 501)!;
    expect(olena).toMatchObject({ name: "Олена Нова", username: "olena_new" });
    expect(olena.games).toHaveLength(2);
  });

  it("gives the username without @, and none when there isn't one", async () => {
    db.seed("rating_polls", poll("p1", { createdAt: "2026-09-02T10:00:00.000Z" }));
    db.seed(
      "rating_votes",
      vote("p1", 501, 8, { firstName: "Олена", lastName: "", username: "@olena" }),
      vote("p1", 502, 8, { firstName: "Іван", lastName: "Другий", username: "" })
    );
    const { players: list } = await month("2026-09");
    expect(list.find((p) => p.telegramUserId === 501)).toMatchObject({ name: "Олена", username: "olena" });
    expect(list.find((p) => p.telegramUserId === 502)).not.toHaveProperty("username");
  });

  it("adds the contact from the person's site profile when they have one", async () => {
    db.seed("users", user(501, { telegramOrViberContact: "  +380501112233 " }), user(502, { telegramOrViberContact: "   " }));
    db.seed("rating_polls", poll("p1", { createdAt: "2026-09-02T10:00:00.000Z" }));
    db.seed("rating_votes", vote("p1", 501, 8), vote("p1", 502, 8), vote("p1", 503, 8));
    const { players: list } = await month("2026-09");
    expect(list.find((p) => p.telegramUserId === 501)?.contact).toBe("+380501112233");
    expect(list.find((p) => p.telegramUserId === 502)).not.toHaveProperty("contact");
    expect(list.find((p) => p.telegramUserId === 503)).not.toHaveProperty("contact");
  });

  it("is not anonymised — real names, whatever the site-wide switch says", async () => {
    seedSeptember();
    const res = await month("2026-09");
    expect(res.players.map((p) => p.name)).toContain("Олена Перша");
    await call("PATCH /admin/settings/anonymize-toggle", { body: { anonymizeLoggedOutView: true }, token: await adminToken() });
    expect((await month("2026-09")).players.map((p) => p.name)).toContain("Олена Перша");
  });
});

describe("GET /treasurer/players — game masters chip in too", () => {
  /** Petro (222) ran "pm" in September; Olena (501) played in it. */
  function petroRunsAGame(over: Parameters<typeof poll>[1] = {}) {
    db.seed(
      "rating_polls",
      poll("pm", {
        createdAt: "2026-09-12T10:00:00.000Z",
        creatorUserId: 222,
        creatorFirstName: "Петро",
        creatorLastName: "Ведучий",
        creatorUsername: "petro_gm",
        ...over,
      })
    );
    db.seed("rating_votes", vote("pm", 501, 8, { firstName: "Олена", lastName: "Перша" }));
  }
  const petro = async () => (await month("2026-09")).players.find((p) => p.telegramUserId === 222);

  it("lists a master who only ran games, with the game marked as the one they ran", async () => {
    petroRunsAGame();
    expect(await petro()).toEqual({
      telegramUserId: 222,
      name: "Петро Ведучий",
      username: "petro_gm",
      games: [{ pollId: "pm", title: "D&D: pm", playedAt: "2026-09-12T10:00:00.000Z", asMaster: true }],
    });
  });

  it("does not mark the games a person played, only the ones they ran", async () => {
    petroRunsAGame();
    const olena = (await month("2026-09")).players.find((p) => p.telegramUserId === 501)!;
    expect(olena.games).toHaveLength(1);
    expect(olena.games[0]).not.toHaveProperty("asMaster");
  });

  it("puts a master who also played into one entry, their games in date order", async () => {
    petroRunsAGame(); // Petro runs pm on Sep 12
    db.seed("rating_polls", poll("early", { createdAt: "2026-09-02T10:00:00.000Z", creatorUserId: 333, creatorFirstName: "Ганна", creatorLastName: "Інша" }));
    db.seed("rating_polls", poll("late", { createdAt: "2026-09-25T10:00:00.000Z", creatorUserId: 333, creatorFirstName: "Ганна", creatorLastName: "Інша" }));
    db.seed("rating_votes", vote("early", 222, 9, { firstName: "Петро", lastName: "Ведучий" }), vote("late", 222, 9, { firstName: "Петро", lastName: "Ведучий" }));

    const all = (await month("2026-09")).players;

    expect(all.filter((p) => p.telegramUserId === 222)).toHaveLength(1);
    expect((await petro())!.games.map((g) => [g.pollId, g.asMaster === true])).toEqual([
      ["early", false],
      ["pm", true],
      ["late", false],
    ]);
  });

  it("counts a master who ran several games as one person", async () => {
    petroRunsAGame();
    db.seed("rating_polls", poll("pm2", { createdAt: "2026-09-19T10:00:00.000Z", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" }));
    db.seed("rating_votes", vote("pm2", 502, 8));
    const result = await month("2026-09");
    expect(result.players.filter((p) => p.telegramUserId === 222)).toHaveLength(1);
    expect((await petro())!.games.map((g) => g.pollId)).toEqual(["pm", "pm2"]);
    expect(result.players).toHaveLength(3); // Petro, Olena, and 502
  });

  it("leaves out a master whose game nobody played, like the game itself", async () => {
    db.seed("rating_polls", poll("empty", { createdAt: "2026-09-12T10:00:00.000Z", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" }));
    expect(await month("2026-09")).toEqual({ month: "2026-09", gamesCount: 0, monthlyFee: 500, players: [], firstTimers: [] });
  });

  it("leaves out a master whose game has only their own vote", async () => {
    db.seed("rating_polls", poll("solo", { createdAt: "2026-09-12T10:00:00.000Z", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" }));
    db.seed("rating_votes", vote("solo", 222, 9));
    expect((await month("2026-09")).players).toEqual([]);
  });

  it("has nobody to add for an old game that was never given a master", async () => {
    db.seed("rating_polls", { pollId: "old", questionText: "Оцінка (Стара гра)", createdAt: "2026-09-12T10:00:00.000Z" });
    db.seed("rating_votes", vote("old", 501, 8, { firstName: "Олена", lastName: "Перша" }));
    const result = await month("2026-09");
    expect(result.players.map((p) => p.name)).toEqual(["Олена Перша"]);
    expect(result.gamesCount).toBe(1);
  });

  it("shows the master's current name: the newest record, a vote or a poll, wins", async () => {
    // Petro ran a game in early September as "Петро Старий"…
    petroRunsAGame({ createdAt: "2026-09-03T10:00:00.000Z", creatorLastName: "Старий", creatorUsername: "petro_old" });
    // …and voted in someone else's game late in the month as "Петро Новий".
    db.seed("rating_polls", poll("other", { createdAt: "2026-09-20T10:00:00.000Z", creatorUserId: 333, creatorFirstName: "Ганна", creatorLastName: "Інша" }));
    db.seed("rating_votes", vote("other", 222, 9, { firstName: "Петро", lastName: "Новий", username: "petro_new", answeredAt: "2026-09-20T12:00:00.000Z" }));
    expect(await petro()).toMatchObject({ name: "Петро Новий", username: "petro_new" });
  });

  it("takes the name from a game the master ran when that is the newest thing known about them", async () => {
    db.seed("rating_polls", poll("old-vote", { createdAt: "2026-09-02T10:00:00.000Z", creatorUserId: 333, creatorFirstName: "Ганна", creatorLastName: "Інша" }));
    db.seed("rating_votes", vote("old-vote", 222, 9, { firstName: "Петро", lastName: "Старий", username: "petro_old", answeredAt: "2026-09-02T12:00:00.000Z" }));
    petroRunsAGame({ createdAt: "2026-09-25T10:00:00.000Z", creatorLastName: "Новий", creatorUsername: "petro_new" });
    expect(await petro()).toMatchObject({ name: "Петро Новий", username: "petro_new" });
  });

  it("adds the master's contact from their site profile", async () => {
    petroRunsAGame();
    db.seed("users", user(222, { telegramOrViberContact: " +380509998877 " }));
    expect((await petro())!.contact).toBe("+380509998877");
  });

  it("falls back to the username, then the id, when a game's master has no name on record", async () => {
    petroRunsAGame({ creatorFirstName: undefined, creatorLastName: undefined, creatorUsername: "petro_gm" });
    expect((await petro())!.name).toBe("petro_gm");

    db.seed("rating_polls", poll("pm", { createdAt: "2026-09-12T10:00:00.000Z", creatorUserId: 222, creatorFirstName: undefined, creatorLastName: undefined, creatorUsername: undefined }));
    expect((await petro())!.name).toBe("222");
  });

  it("does not make the games bigger: the count is still games with a player", async () => {
    petroRunsAGame();
    expect((await month("2026-09")).gamesCount).toBe(1);
  });
});

describe("GET /treasurer/players — which month a game belongs to (Kyiv time)", () => {
  /** A poll with one player, created at `at`. */
  function gameAt(id: string, at: string) {
    db.seed("rating_polls", poll(id, { createdAt: at }));
    db.seed("rating_votes", vote(id, 501, 8, { answeredAt: at }));
  }
  const ids = async (m: string) => [...new Set((await month(m)).players.flatMap((p) => p.games.map((g) => g.pollId)))].sort();

  it("starts a summer month at 21:00 UTC the evening before (UTC+3)", async () => {
    gameAt("aug-last-second", "2026-08-31T20:59:59.000Z"); // 23:59:59 on 31 Aug in Kyiv
    gameAt("sep-first-second", "2026-08-31T21:00:00.000Z"); // 00:00:00 on 1 Sep in Kyiv
    gameAt("sep-last-second", "2026-09-30T20:59:59.000Z");
    gameAt("oct-first-second", "2026-09-30T21:00:00.000Z");

    expect(await ids("2026-08")).toEqual(["aug-last-second"]);
    expect(await ids("2026-09")).toEqual(["sep-first-second", "sep-last-second"]);
    expect(await ids("2026-10")).toEqual(["oct-first-second"]);
  });

  it("starts a winter month at 22:00 UTC the evening before (UTC+2)", async () => {
    gameAt("dec-last-second", "2026-12-31T21:59:59.000Z");
    gameAt("jan-first-second", "2026-12-31T22:00:00.000Z");

    expect(await ids("2026-12")).toEqual(["dec-last-second"]);
    expect(await ids("2027-01")).toEqual(["jan-first-second"]);
  });
});

describe("GET /treasurer/players — the first game is free", () => {
  // The people here (800 and up) have no game behind them unless a test gives them one.
  const NEWBIE = 801;
  const OTHER = 802;

  /** A game made at `at`, with these players and, when given, this master. */
  function play(pollId: string, at: string, players: number[], master?: number) {
    db.seed("rating_polls", {
      pollId,
      questionText: `Оцінка (D&D: ${pollId})`,
      createdAt: at,
      ...(master !== undefined && { creatorUserId: master, creatorFirstName: `Майстер${master}`, creatorLastName: "Тестовий" }),
    });
    db.seed("rating_votes", ...players.map((id) => vote(pollId, id, 8, { answeredAt: at })));
  }
  /** The ids in a month's list, in order. */
  const listed = async (m: string) => (await month(m)).players.map((p) => p.telegramUserId).sort((a, b) => a - b);
  /** The ids of those the month's list leaves out because it was their first game, in order. */
  const leftOut = async (m: string) => (await month(m)).firstTimers.map((p) => p.telegramUserId).sort((a, b) => a - b);

  it("leaves a newcomer out of the month of their first game, though the game still counts as a game", async () => {
    play("first", "2026-11-10T10:00:00.000Z", [NEWBIE]);
    const november = await month("2026-11");
    expect(november).toMatchObject({ month: "2026-11", gamesCount: 1, monthlyFee: 500, players: [] });
    // They are not thrown away: they come back as the ones left out because it was their first game.
    expect(november.firstTimers).toEqual([
      {
        telegramUserId: NEWBIE,
        name: "Гравець801 Тестовий",
        games: [{ pollId: "first", title: "D&D: first", playedAt: "2026-11-10T10:00:00.000Z" }],
      },
    ]);
  });

  it("puts them in the month of their second game, and lists only the games of that month", async () => {
    play("nov", "2026-11-10T10:00:00.000Z", [NEWBIE]);
    play("dec", "2026-12-08T10:00:00.000Z", [NEWBIE]);

    expect(await listed("2026-11")).toEqual([]);
    expect(await leftOut("2026-11")).toEqual([NEWBIE]);
    const december = (await month("2026-12")).players;
    expect(december.map((p) => p.telegramUserId)).toEqual([NEWBIE]);
    expect(december[0].games.map((g) => g.pollId)).toEqual(["dec"]);
    expect(await leftOut("2026-12")).toEqual([]); // in one list or the other, never both
  });

  it("puts them in the month of their first game when they played a second one in the same month", async () => {
    play("early", "2026-11-05T10:00:00.000Z", [NEWBIE]);
    play("late", "2026-11-19T10:00:00.000Z", [NEWBIE]);

    const november = (await month("2026-11")).players;
    expect(november.map((p) => p.telegramUserId)).toEqual([NEWBIE]);
    expect(november[0].games.map((g) => g.pollId)).toEqual(["early", "late"]);
    expect(await leftOut("2026-11")).toEqual([]);
  });

  it("asks for every later month too, not only the second game", async () => {
    play("nov", "2026-11-10T10:00:00.000Z", [NEWBIE]);
    play("dec", "2026-12-08T10:00:00.000Z", [NEWBIE]);
    play("jan", "2027-01-12T10:00:00.000Z", [NEWBIE]);

    expect([await listed("2026-11"), await listed("2026-12"), await listed("2027-01")]).toEqual([[], [NEWBIE], [NEWBIE]]);
  });

  it("asks for nothing in a month without a game of theirs, and for the second game when it comes", async () => {
    play("nov", "2026-11-10T10:00:00.000Z", [NEWBIE]);
    play("jan", "2027-01-12T10:00:00.000Z", [NEWBIE]);

    expect([await listed("2026-11"), await listed("2026-12"), await listed("2027-01")]).toEqual([[], [], [NEWBIE]]);
    // December: they played before but not that month, so there is nothing to say about them at all.
    expect([await leftOut("2026-11"), await leftOut("2026-12"), await leftOut("2027-01")]).toEqual([[NEWBIE], [], []]);
  });

  it("does not let a game played later change who was a newcomer in an earlier month", async () => {
    play("nov", "2026-11-10T10:00:00.000Z", [NEWBIE]);
    expect(await listed("2026-11")).toEqual([]);

    play("dec", "2026-12-08T10:00:00.000Z", [NEWBIE]);
    play("dec2", "2026-12-15T10:00:00.000Z", [NEWBIE]);
    expect(await listed("2026-11")).toEqual([]);
  });

  it("judges each person on their own, also within one game", async () => {
    play("old", "2026-10-03T10:00:00.000Z", [OTHER]);
    play("together", "2026-11-10T10:00:00.000Z", [NEWBIE, OTHER]);

    const november = await month("2026-11");
    expect(november.players.map((p) => p.telegramUserId)).toEqual([OTHER]);
    expect(november.firstTimers.map((p) => p.telegramUserId)).toEqual([NEWBIE]);
    expect(november.gamesCount).toBe(1);
  });

  it("does not take a poll nobody played in, or one with only its master's vote, for a game they played", async () => {
    // The master's own vote on their game is not a player; neither of these is a game.
    db.seed("rating_polls", { pollId: "ghost", questionText: "Оцінка (Привид)", createdAt: "2026-10-05T10:00:00.000Z", creatorUserId: NEWBIE });
    db.seed("rating_polls", { pollId: "solo", questionText: "Оцінка (Соло)", createdAt: "2026-10-06T10:00:00.000Z", creatorUserId: NEWBIE });
    db.seed("rating_votes", vote("solo", NEWBIE, 9));
    play("real", "2026-11-10T10:00:00.000Z", [NEWBIE]);

    expect(await listed("2026-11")).toEqual([]);
  });

  it("counts a game run as a master as a game, and a master's own vote on it as no second one", async () => {
    // First game as a master, with the master's own vote on it: still one game, so free.
    play("run", "2026-11-04T10:00:00.000Z", [803, OTHER], NEWBIE);
    db.seed("rating_votes", vote("run", NEWBIE, 9));
    expect(await listed("2026-11")).not.toContain(NEWBIE);
    const named = (await month("2026-11")).firstTimers.find((p) => p.telegramUserId === NEWBIE);
    expect(named?.games).toEqual([expect.objectContaining({ pollId: "run", asMaster: true })]);

    // A second one the same month makes them pay.
    play("run2", "2026-11-18T10:00:00.000Z", [804], NEWBIE);
    expect(await listed("2026-11")).toContain(NEWBIE);
  });

  it("counts the games a master played before they ran one", async () => {
    play("played", "2026-10-03T10:00:00.000Z", [NEWBIE]);
    play("run", "2026-11-04T10:00:00.000Z", [803], NEWBIE);

    expect(await listed("2026-11")).toEqual([NEWBIE]);
  });

  it("goes by the calendar in Kyiv: a game just after midnight there is the next month's, though still the old month in UTC", async () => {
    play("late-oct", "2026-10-31T21:30:00.000Z", [NEWBIE]); // 23:30 on 31 Oct in Kyiv (UTC+2)
    play("early-nov", "2026-10-31T22:30:00.000Z", [NEWBIE]); // 00:30 on 1 Nov in Kyiv

    // Two games in October by the UTC clock, one in each month by the one in Kyiv.
    expect(await listed("2026-10")).toEqual([]);
    expect(await listed("2026-11")).toEqual([NEWBIE]);
  });

  it("leaves a month with only newcomers' first games as no payers", async () => {
    play("a", "2026-11-03T10:00:00.000Z", [NEWBIE], 805);
    play("b", "2026-11-04T10:00:00.000Z", [OTHER], 806);

    const november = await month("2026-11");
    expect(november).toMatchObject({ gamesCount: 2, players: [] });
    expect(november.firstTimers.map((p) => p.telegramUserId)).toEqual([NEWBIE, OTHER, 805, 806].sort((a, b) => a - b));
  });
});

describe("kyivMonth", () => {
  it("reads a timestamp on the calendar in Kyiv", () => {
    expect(kyivMonth("2026-08-31T21:00:00.000Z")).toBe("2026-09");
    expect(kyivMonth("2026-01-15T12:00:00.000Z")).toBe("2026-01");
  });

  it("says nothing about a timestamp that is not one", () => {
    expect(kyivMonth("not a date")).toBeNull();
    expect(kyivMonth("")).toBeNull();
  });
});
