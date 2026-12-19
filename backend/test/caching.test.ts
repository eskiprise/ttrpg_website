import { describe, expect, it } from "vitest";
import { gm, poll, system } from "./data";
import { call, tokenFor, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

/** Every public page that may be cached, with what it needs in the database to answer 200. */
const CACHEABLE: [route: string, params: Record<string, string> | undefined, seed: () => void][] = [
  ["GET /game-systems", undefined, () => undefined],
  ["GET /game-systems/{systemId}", { systemId: "dnd" }, () => db.seed("game_systems", system("s1", "D&D"))],
  ["GET /game-masters", undefined, () => undefined],
  ["GET /game-masters/{userId}", { userId: "111" }, () => db.seed("users", gm(111))],
  ["GET /game-log", undefined, () => undefined],
  ["GET /game-log/{pollId}", { pollId: "p1" }, () => db.seed("rating_polls", poll("p1"))],
  ["GET /statistics", undefined, () => undefined],
  ["GET /media", undefined, () => undefined],
];

describe("browser caching of public pages", () => {
  it.each(CACHEABLE)("%s may be kept for a minute by a logged-out visitor's browser", async (route, params, seed) => {
    seed();
    const res = await call(route, { params });
    expect(res.status).toBe(200);
    expect(res.headers["Cache-Control"]).toBe("public, max-age=60");
  });

  it.each(CACHEABLE)("%s says its answer depends on who is asking and from where", async (route, params, seed) => {
    seed();
    const res = await call(route, { params });
    expect(res.headers.Vary).toBe("Origin, Authorization");
  });

  it.each(CACHEABLE)("%s is never cached for a logged-in member — theirs shows real names", async (route, params, seed) => {
    seed();
    db.seed("users", gm(300));
    const res = await call(route, { params, token: await tokenFor(300) });
    expect(res.status).toBe(200);
    expect(res.headers).not.toHaveProperty("Cache-Control");
    expect(res.headers.Vary).toBe("Origin, Authorization");
  });

  it("is not applied to a request with any Authorization header, even a worthless one", async () => {
    const res = await call("GET /game-systems", { token: "garbage" });
    expect(res.headers).not.toHaveProperty("Cache-Control");
  });

  it("is not applied to an error, such as a game that does not exist", async () => {
    const res = await call("GET /game-log/{pollId}", { params: { pollId: "nope" } });
    expect(res.status).toBe(404);
    expect(res.headers).not.toHaveProperty("Cache-Control");
  });

  it.each([
    ["GET /game-log/{pollId}/comments", { pollId: "p1" }],
    ["GET /health", undefined],
  ])("is not applied to %s — it has to show what was just posted", async (route, params) => {
    const res = await call(route, { params });
    expect(res.status).toBe(200);
    expect(res.headers).not.toHaveProperty("Cache-Control");
  });

  it("is not applied to anything a member or admin fetches", async () => {
    const member = await tokenFor(300);
    db.seed("users", gm(300));
    for (const route of ["GET /me", "GET /members"]) {
      const res = await call(route, { token: member });
      expect(res.headers, route).not.toHaveProperty("Cache-Control");
    }
  });

  it("is not applied to a write", async () => {
    const res = await call("POST /signup", { body: { firstName: "Іра", telegramOrViberContact: "@ira" } });
    expect(res.status).toBe(201);
    expect(res.headers).not.toHaveProperty("Cache-Control");
  });

  it("varies by origin on every response, so a cached CORS answer is never served to another site", async () => {
    for (const route of ["GET /health", "GET /no-such-route", "POST /signup"]) {
      const res = await call(route, { body: {}, origin: "http://localhost:5173" });
      expect(res.headers.Vary, route).toBe("Origin");
    }
  });
});
