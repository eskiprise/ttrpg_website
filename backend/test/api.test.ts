import { describe, expect, it, vi } from "vitest";
import { call, useBackendFakes } from "./harness";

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

  // KNOWN ISSUE (code review, 2026-12): 26 handlers do JSON.parse(event.body) unguarded,
  // so a client's malformed body is reported as a server fault. Flip these two to plain
  // `it` once a shared parseBody helper turns them into 400s.
  it.fails("answers malformed JSON with 400, not 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await call("POST /signup", { body: "{not json" });
    expect(res.status).toBe(400);
  });

  it.fails("answers a JSON `null` body with 400, not 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await call("POST /signup", { body: "null" });
    expect(res.status).toBe(400);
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
