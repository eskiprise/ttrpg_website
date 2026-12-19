import { describe, expect, it } from "vitest";
import type { MonthlyPlayersResponse } from "@ttrpg-club/shared";
import { poll, user, vote } from "./data";
import { adminToken, call, tokenFor, useBackendFakes } from "./harness";
import { kyivMonth } from "../src/handlers/resources/treasurer";

const { db } = useBackendFakes();

const TREASURER = 700;

/** A treasurer who is logged in. */
async function treasurerToken() {
  db.seed("users", user(TREASURER, { roles: ["player", "treasurer"] }));
  return tokenFor(TREASURER);
}

const players = (month: string | undefined, token?: string) =>
  call("GET /treasurer/players", { query: month === undefined ? {} : { month }, token });
const month = async (m: string) => (await players(m, await treasurerToken())).body as MonthlyPlayersResponse;

/**
 *   p1  Sep 05  GM 111  votes: 501 Олена, 502 Іван, 111 (the GM himself)
 *   p2  Sep 12  GM 222  votes: 501 Олена, 111 Марія (who plays in somebody else's game)
 *   p3  Aug 10  GM 111  votes: 503 Ірина      — another month
 *   p4  Sep 20  GM 111  no votes at all        — nobody to ask
 */
function seedSeptember() {
  db.seed(
    "rating_polls",
    poll("p1", { createdAt: "2026-09-05T10:00:00.000Z", questionText: "Оцінка (D&D: Шахти)", creatorUserId: 111 }),
    poll("p2", { createdAt: "2026-09-12T10:00:00.000Z", questionText: "Оцінка (Delta Green: Справа)", creatorUserId: 222 }),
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
    expect(await month("2025-01")).toEqual({ month: "2025-01", gamesCount: 0, players: [] });
  });
});

describe("GET /treasurer/players — who played", () => {
  it("lists each person once, with every game they played that month", async () => {
    seedSeptember();
    const result = await month("2026-09");

    expect(result.month).toBe("2026-09");
    expect(result.players.map((p) => [p.name, p.games.length])).toEqual([
      ["Іван Другий", 1],
      ["Марія Майстер", 1],
      ["Олена Перша", 2],
    ]);
    const olena = result.players.find((p) => p.telegramUserId === 501)!;
    expect(olena.games).toEqual([
      { pollId: "p1", title: "D&D: Шахти", playedAt: "2026-09-05T10:00:00.000Z" },
      { pollId: "p2", title: "Delta Green: Справа", playedAt: "2026-09-12T10:00:00.000Z" },
    ]);
  });

  it("does not count a game master's own vote on their game, but does when they play in another", async () => {
    seedSeptember();
    const maria = (await month("2026-09")).players.find((p) => p.telegramUserId === 111)!;
    expect(maria.games.map((g) => g.pollId)).toEqual(["p2"]);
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
    const [olena] = (await month("2026-09")).players;
    expect(olena.games.map((g) => g.title)).toEqual(["Рання", "Середня", "Пізня"]);
  });

  it("leaves out other months", async () => {
    seedSeptember();
    expect((await month("2026-08")).players.map((p) => p.name)).toEqual(["Ірина Серпнева"]);
    expect(JSON.stringify(await month("2026-09"))).not.toContain("Ірина");
  });

  it("keeps a game that has only its game master's vote out of the count", async () => {
    db.seed("rating_polls", poll("solo", { createdAt: "2026-09-03T10:00:00.000Z", creatorUserId: 111 }));
    db.seed("rating_votes", vote("solo", 111, 9));
    expect(await month("2026-09")).toEqual({ month: "2026-09", gamesCount: 0, players: [] });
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
    const [olena] = (await month("2026-09")).players;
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

describe("GET /treasurer/players — which month a game belongs to (Kyiv time)", () => {
  /** A poll with one player, created at `at`. */
  function gameAt(id: string, at: string) {
    db.seed("rating_polls", poll(id, { createdAt: at }));
    db.seed("rating_votes", vote(id, 501, 8, { answeredAt: at }));
  }
  const ids = async (m: string) => (await month(m)).players.flatMap((p) => p.games.map((g) => g.pollId)).sort();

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
