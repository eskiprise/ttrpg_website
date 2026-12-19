import { describe, expect, it, vi } from "vitest";
import type { TelegramGameSummary } from "@ttrpg-club/shared";
import { poll, vote } from "./data";
import { call, signedInitData, useBackendFakes } from "./harness";

const { db, telegram } = useBackendFakes();

const SECOND = 1000;
const ME = { id: 4242, first_name: "Олена", last_name: "Гравчиня" };

const byScore = () => call("GET /game-log", { query: { sortBy: "score" } });
const statistics = () => call("GET /statistics", {});
const miniApp = (routeKey: string) => {
  telegram.addMember(ME.id);
  return call(routeKey, { body: { initData: signedInitData(ME) } });
};
const voteScans = () => db.count("Scan", "rating_votes");
const voteQueries = () => db.count("Query", "rating_votes");
const scores = (res: { body: { games: TelegramGameSummary[] } }) =>
  Object.fromEntries(res.body.games.map((g) => [g.pollId, [g.playerCount, g.averageScore]]));

/** Sets the clock; only Date is faked, so nothing else waits on a timer. */
function clock(start = "2026-12-01T12:00:00Z") {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(start));
  return (afterMs: number) => vi.setSystemTime(new Date(new Date(start).getTime() + afterMs));
}

function seed() {
  db.seed("rating_polls", poll("a"), poll("b"), poll("c"));
  db.seed("rating_votes", vote("a", 501, 8), vote("a", 502, 10), vote("b", 501, 6));
}

describe("the club's votes are read once and reused for a minute", () => {
  it("reads them with one Scan — no Query per game — and gets the right numbers", async () => {
    seed();
    const res = await byScore();

    expect(voteScans()).toBe(1);
    expect(voteQueries()).toBe(0);
    expect(scores(res)).toEqual({ a: [2, 9], b: [1, 6], c: [0, null] });
  });

  it("reads them page by page when the table is bigger than one Scan page", async () => {
    seed();
    db.pageSize = 1;
    const res = await byScore();
    expect(voteScans()).toBeGreaterThan(1);
    expect(scores(res)).toEqual({ a: [2, 9], b: [1, 6], c: [0, null] });
  });

  it("does not read them again for the next request within the minute", async () => {
    seed();
    const at = clock();
    await byScore();
    at(59 * SECOND);
    await byScore();
    expect(voteScans()).toBe(1);
  });

  it("reads them again after a minute, and then shows the new vote", async () => {
    seed();
    const at = clock();
    await byScore();

    db.seed("rating_votes", vote("b", 503, 10));
    at(30 * SECOND);
    expect(scores(await byScore()).b).toEqual([1, 6]); // not yet — the minute's votes are reused

    at(61 * SECOND);
    expect(scores(await byScore()).b).toEqual([2, 8]);
    expect(voteScans()).toBe(2);
  });

  it("shares one read between requests that arrive together", async () => {
    seed();
    await Promise.all([byScore(), byScore(), statistics()]);
    expect(voteScans()).toBe(1);
  });

  it("is shared by the game log, the statistics page and the Mini App", async () => {
    seed();
    await byScore();
    await statistics();
    expect((await miniApp("POST /telegram/leaderboard")).status).toBe(200);
    expect((await miniApp("POST /telegram/games/all")).status).toBe(200);
    expect(voteScans()).toBe(1);
    expect(voteQueries()).toBe(0);
  });

  it("gives the Mini App's list the same scores and counts as the site", async () => {
    seed();
    const res = await miniApp("POST /telegram/games/all");
    expect(scores(res)).toEqual({ a: [2, 9], b: [1, 6], c: [0, null] });
  });

  it("does not keep a failed read: the next request tries again", async () => {
    seed();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.failOn((c) => c.kind === "Scan" && c.table === "rating_votes");

    expect((await byScore()).status).toBe(500);
    const retry = await byScore();

    expect(retry.status).toBe(200);
    expect(scores(retry).a).toEqual([2, 9]);
    expect(voteScans()).toBe(2);
  });

  it("leaves a single game's own page always fresh", async () => {
    seed();
    await byScore(); // the votes are now remembered

    db.seed("rating_votes", vote("b", 503, 10));
    const detail = await call("GET /game-log/{pollId}", { params: { pollId: "b" } });

    expect(detail.body.game).toMatchObject({ playerCount: 2, averageScore: 8 });
  });

  it("is forgotten between tests, so one test's votes never leak into another", async () => {
    // The harness resets the cache before each test; this file's first tests read votes
    // that this one never seeded.
    db.seed("rating_polls", poll("z"));
    db.seed("rating_votes", vote("z", 501, 5));
    expect(scores(await byScore())).toEqual({ z: [1, 5] });
  });
});
