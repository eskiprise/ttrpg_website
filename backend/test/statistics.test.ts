import { describe, expect, it } from "vitest";
import type { ClubStatistics } from "@ttrpg-club/shared";
import { poll, system, vote } from "./data";
import { adminToken, call, tokenFor, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

const NICKNAME = /^[A-Z][a-z]+ [A-Z][a-z]+$/;

/**
 *   p1  Aug 10  D&D          GM 111 Марія   votes: 501→8, 502→10, 111 (the GM)→9   avg 9
 *   p2  Sep 05  Delta Green  GM 222 Петро   votes: 501→6                           avg 6
 */
function seedStats() {
  db.seed("game_systems", system("s-dnd", "D&D"), system("s-dg", "Delta Green"));
  db.seed(
    "rating_polls",
    poll("p1", { createdAt: "2026-08-10T10:00:00.000Z", questionText: "Оцінка (D&D: Шахти)", creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }),
    poll("p2", { createdAt: "2026-09-05T10:00:00.000Z", questionText: "Оцінка (Delta Green: Справа)", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" })
  );
  db.seed(
    "rating_votes",
    vote("p1", 501, 8, { firstName: "Олена", lastName: "Перша" }),
    vote("p1", 502, 10, { firstName: "Іван", lastName: "Другий" }),
    vote("p1", 111, 9, { firstName: "Марія", lastName: "Майстер" }),
    vote("p2", 501, 6, { firstName: "Олена", lastName: "Перша" })
  );
}

const stats = async (query: Record<string, string> = {}, token?: string) => {
  const res = await call("GET /statistics", { query, token });
  return { status: res.status, s: res.body.statistics as ClubStatistics };
};

describe("GET /statistics", () => {
  it("adds up the club's activity — public, no login", async () => {
    seedStats();
    const { status, s } = await stats();

    expect(status).toBe(200);
    expect(s.totalGames).toBe(2);
    expect(s.totalSeats).toBe(4);   // seats taken: every vote, the GM's own included
    expect(s.totalPlayers).toBe(3); // distinct people: 501 (played twice), 502 and the GM 111
    expect(s.averageScore).toBe(7.5); // mean of the games' averages: (9 + 6) / 2
    expect(s.highestRatedGame).toMatchObject({ pollId: "p1", averageScore: 9 });
    expect(s.gamesPerMonth).toEqual([
      { month: "2026-08", count: 1 },
      { month: "2026-09", count: 1 },
    ]);
  });

  it("tallies how often each rating was given", async () => {
    seedStats();
    const { s } = await stats();
    expect(s.ratingDistribution.totalVotes).toBe(4);
    expect(s.ratingDistribution.counts).toHaveLength(10);
    expect(s.ratingDistribution.counts.map((count, i) => [i + 1, count]).filter(([, count]) => count)).toEqual([
      [6, 1],
      [8, 1],
      [9, 1],
      [10, 1],
    ]);
  });

  it("ranks players by games played — not counting a GM's vote on their own game", async () => {
    seedStats();
    const { s } = await stats({}, await tokenFor(300));
    expect(s.topPlayers.map((p) => [p.displayName, p.count])).toEqual([
      ["Олена Перша", 2],
      ["Іван Другий", 1],
    ]);
  });

  it("ranks game masters by games run", async () => {
    seedStats();
    db.seed("rating_polls", poll("p3", { createdAt: "2026-09-06T10:00:00.000Z", creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }));
    const { s } = await stats();
    expect(s.topGameMasters.map((g) => [g.displayName, g.count])).toEqual([
      ["Марія Майстер", 2],
      ["Петро Ведучий", 1],
    ]);
  });

  it("keeps the leaderboards to five names", async () => {
    db.seed("rating_polls", poll("p1"));
    db.seed("rating_votes", ...Array.from({ length: 8 }, (_, i) => vote("p1", 600 + i, 8)));
    expect((await stats()).s.topPlayers).toHaveLength(5);
  });

  it("publishes only the best game, never the worst", async () => {
    seedStats();
    const { s } = await stats();
    expect(JSON.stringify(s)).not.toContain("Справа");
  });

  it("copes with a club that has no games", async () => {
    const { status, s } = await stats();
    expect(status).toBe(200);
    expect(s).toMatchObject({ totalGames: 0, totalSeats: 0, totalPlayers: 0, averageScore: null, highestRatedGame: null, topPlayers: [], topGameMasters: [] });
  });

  describe("filters", () => {
    it("limits to a date range", async () => {
      seedStats();
      expect((await stats({ from: "2026-09-01" })).s).toMatchObject({ totalGames: 1, averageScore: 6 });
      expect((await stats({ to: "2026-08-31" })).s).toMatchObject({ totalGames: 1, averageScore: 9 });
    });

    it("limits to one game master", async () => {
      seedStats();
      expect((await stats({ gmUserId: "222" })).s.totalGames).toBe(1);
    });

    it("limits to one system", async () => {
      seedStats();
      const { s } = await stats({ systemId: "s-dg" });
      expect(s.totalGames).toBe(1);
      expect(s.highestRatedGame?.pollId).toBe("p2");
    });

    it("limits to a score range", async () => {
      seedStats();
      expect((await stats({ minScore: "7" })).s.totalGames).toBe(1);
      expect((await stats({ maxScore: "7" })).s.totalGames).toBe(1);
      expect((await stats({ minScore: "9.5" })).s.totalGames).toBe(0);
    });
  });

  describe("anonymizing players for guests", () => {
    it("shows a guest nicknames for players, but real names for game masters", async () => {
      seedStats();
      const { s } = await stats();
      for (const player of s.topPlayers) expect(player.displayName).toMatch(NICKNAME);
      expect(JSON.stringify(s.topPlayers)).not.toMatch(/Олена|Іван/);
      expect(s.topGameMasters.map((g) => g.displayName)).toContain("Марія Майстер");
    });

    it("shows a logged-in member real names", async () => {
      seedStats();
      const { s } = await stats({}, await tokenFor(300));
      expect(s.topPlayers[0].displayName).toBe("Олена Перша");
    });

    it("shows guests real names once the admin turns anonymizing off", async () => {
      seedStats();
      await call("PATCH /admin/settings/anonymize-toggle", { body: { anonymizeLoggedOutView: false }, token: await adminToken() });
      expect((await stats()).s.topPlayers[0].displayName).toBe("Олена Перша");
    });

    it("gives the same person the same nickname here as in the game log", async () => {
      seedStats();
      const fromStats = (await stats()).s.topPlayers.find((p) => p.count === 2)!.displayName;
      const detail = await call("GET /game-log/{pollId}", { params: { pollId: "p1" } });
      const fromLog = detail.body.game.voters.map((v: { displayName: string; rating: number }) => [v.rating, v.displayName]);
      expect(fromLog.find(([rating]: [number]) => rating === 8)[1]).toBe(fromStats);
    });

    it("does not hand a guest a player's Telegram id — it would undo the nickname", async () => {
      seedStats();
      const { s } = await stats();
      expect(s.topPlayers.length).toBeGreaterThan(0);
      for (const player of s.topPlayers) expect(Object.keys(player).sort()).toEqual(["count", "displayName"]);
      expect(JSON.stringify(s.topPlayers)).not.toMatch(/501|502/);
    });

    it("does not hand a guest the ids either when anonymizing is off — the names may be public, the ids are for members", async () => {
      seedStats();
      await call("PATCH /admin/settings/anonymize-toggle", { body: { anonymizeLoggedOutView: false }, token: await adminToken() });
      const { s } = await stats();
      expect(s.topPlayers.map((p) => p.displayName)).toEqual(["Олена Перша", "Іван Другий"]);
      for (const player of s.topPlayers) expect(player).not.toHaveProperty("telegramUserId");
    });

    it("still gives a logged-in member the ids, and game masters' ids to everyone (their pages are public)", async () => {
      seedStats();
      const member = (await stats({}, await tokenFor(300))).s;
      expect(member.topPlayers.map((p) => p.telegramUserId)).toEqual([501, 502]);
      expect((await stats()).s.topGameMasters.map((g) => g.telegramUserId).sort()).toEqual([111, 222]);
    });
  });
});
