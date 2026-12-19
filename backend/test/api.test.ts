import { describe, expect, it, vi } from "vitest";
import { adminToken, call, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

describe("routing", () => {
  it("answers the health check", async () => {
    const res = await call("GET /health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("answers an unknown route with a JSON 404", async () => {
    const res = await call("GET /no-such-route");
    expect(res.status).toBe(404);
    expect(res.body.error).toContain("GET /no-such-route");
  });

  it("does not register the dev-login route unless DEV_LOGIN_SECRET is set", async () => {
    const res = await call("POST /auth/dev-login", { body: { secret: "x", id: 1, firstName: "A" } });
    expect(res.status).toBe(404);
  });
});

describe("error handling", () => {
  it("passes an HttpError's status and message through", async () => {
    const res = await call("GET /game-systems/{systemId}", { params: { systemId: "nope" } });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Game system not found" });
  });

  it("turns an unexpected failure into a generic 500 that leaks nothing", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.failOn(() => true, new Error("arn:aws:dynamodb:eu-west-2:123456789012:table/secret"));

    const res = await call("GET /media");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Internal server error" });
    expect(log).toHaveBeenCalled(); // …but it is logged for whoever reads CloudWatch
  });

});

describe("a body the client got wrong is the client's error (400), never a server fault (500)", () => {
  // Every route that reads a JSON body, called with an admin session where one is needed.
  const routes: [string, Record<string, string> | undefined, boolean][] = [
    ["POST /signup", undefined, false],
    ["POST /auth/telegram", undefined, false],
    ["PATCH /me/profile", undefined, true],
    ["POST /me/avatar-upload-url", undefined, true],
    ["POST /game-log/{pollId}/comments", { pollId: "p1" }, true],
    ["PATCH /admin/settings/anonymize-toggle", undefined, true],
    ["PATCH /admin/users/{userId}/roles", { userId: "1" }, true],
    ["POST /admin/game-systems", undefined, true],
    ["PATCH /admin/game-systems/{systemId}", { systemId: "s" }, true],
    ["PATCH /admin/game-log/{pollId}", { pollId: "p1" }, true],
    ["POST /admin/media", undefined, true],
    ["PATCH /admin/media/{mediaId}", { mediaId: "m" }, true],
    ["POST /admin/media/upload-url", undefined, true],
    ["POST /telegram/stats", undefined, false],
    ["POST /telegram/polls", undefined, false],
    ["POST /telegram/feedback", undefined, false],
    ["POST /telegram/feedback/eligibility", undefined, false],
    ["POST /telegram/games/all", undefined, false],
    ["POST /telegram/leaderboard", undefined, false],
  ];
  const broken = ["{not json", "null", "[]", "42", '"text"', "{"];

  for (const [route, params, needsAdmin] of routes) {
    it.each(broken)(`${route}: ${"%s"} → 400`, async (body) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const res = await call(route, { params, body, token: needsAdmin ? await adminToken() : undefined });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/JSON/);
    });
  }

  it("treats a missing body as an empty one, not as broken", async () => {
    const res = await call("POST /signup");
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("firstName is required"); // the form's own message, not a parse error
  });

  it("treats a blank body the same way", async () => {
    expect((await call("POST /signup", { body: "   " })).body.error).toBe("firstName is required");
  });

  it("never reports these as server errors in the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await call("POST /signup", { body: "{not json" });
    expect(log).not.toHaveBeenCalled();
  });
});

describe("CORS", () => {
  it("reflects an allowed origin", async () => {
    const res = await call("GET /health", { origin: "http://localhost:5173" });
    expect(res.headers["Access-Control-Allow-Origin"]).toBe("http://localhost:5173");
  });

  it("never reflects an origin that is not on the allowlist", async () => {
    const res = await call("GET /health", { origin: "https://evil.example" });
    expect(res.headers["Access-Control-Allow-Origin"]).toBe("https://dnaclub.com.ua");
  });

  it("falls back to the first allowed origin when the request has none", async () => {
    const res = await call("GET /health");
    expect(res.headers["Access-Control-Allow-Origin"]).toBe("https://dnaclub.com.ua");
  });

  it("allows the headers and methods the site's requests use", async () => {
    const res = await call("GET /health");
    expect(res.headers["Access-Control-Allow-Headers"]).toContain("Authorization");
    expect(String(res.headers["Access-Control-Allow-Methods"])).toMatch(/PATCH.*DELETE|DELETE.*PATCH/);
  });

  it("keeps the CORS headers on error responses too", async () => {
    const res = await call("GET /no-such-route", { origin: "http://localhost:5173" });
    expect(res.status).toBe(404);
    expect(res.headers["Access-Control-Allow-Origin"]).toBe("http://localhost:5173");
  });
});
