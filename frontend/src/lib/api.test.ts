import { describe, expect, it, vi } from "vitest";
import { deferred, fail, mockApi } from "../test/api";
import { ApiError, apiFetch, pendingRequests } from "./api";

describe("apiFetch", () => {
  it("GETs JSON from the API base URL", async () => {
    const api = mockApi({ "GET /game-systems": { systems: [] } });
    expect(await apiFetch("/game-systems")).toEqual({ systems: [] });
    expect(api.fetch.mock.calls[0][0]).toBe("http://api.test/game-systems");
    expect(api.fetch.mock.calls[0][1]).toMatchObject({ method: "GET" });
  });

  it("sends a JSON body with its content type", async () => {
    const api = mockApi({ "POST /signup": ({ body }) => ({ echoed: body }) });
    const result = await apiFetch("/signup", { method: "POST", body: { firstName: "Іра" } });
    expect(result).toEqual({ echoed: { firstName: "Іра" } });
    expect(api.fetch.mock.calls[0][1].headers).toMatchObject({ "Content-Type": "application/json" });
  });

  it("sends the session token as a Bearer header — and no header without one", async () => {
    const api = mockApi({ "GET /me": {} });
    await apiFetch("/me", { token: "abc" });
    await apiFetch("/me", { token: null });
    expect(api.fetch.mock.calls[0][1].headers).toMatchObject({ Authorization: "Bearer abc" });
    expect(api.fetch.mock.calls[1][1].headers).not.toHaveProperty("Authorization");
  });

  it("returns undefined for a 204", async () => {
    mockApi({ "DELETE /admin/media/x": () => ({}) });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
    expect(await apiFetch("/admin/media/x", { method: "DELETE" })).toBeUndefined();
  });

  it("throws an ApiError carrying the status and the server's message", async () => {
    mockApi({ "GET /game-systems/x": () => fail(404, "Game system not found") });
    const error = await apiFetch("/game-systems/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, message: "Game system not found" });
  });

  it("falls back to the status text when an error has no JSON body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 502, statusText: "Bad Gateway" })));
    await expect(apiFetch("/x")).rejects.toMatchObject({ status: 502, message: "Bad Gateway" });
  });

  it("lets a network failure through as it is", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(apiFetch("/x")).rejects.toThrow("Failed to fetch");
  });
});

describe("pendingRequests — what the page-settled check watches", () => {
  it("counts requests in flight", async () => {
    const hold = deferred<unknown>();
    mockApi({ "GET /slow": () => hold.promise });

    expect(pendingRequests()).toBe(0);
    const request = apiFetch("/slow");
    expect(pendingRequests()).toBe(1);
    hold.resolve({});
    await request;
    expect(pendingRequests()).toBe(0);
  });

  it("counts several at once", async () => {
    const hold = deferred<unknown>();
    mockApi({ "GET /a": () => hold.promise, "GET /b": () => hold.promise });
    const both = Promise.all([apiFetch("/a"), apiFetch("/b")]);
    expect(pendingRequests()).toBe(2);
    hold.resolve({});
    await both;
    expect(pendingRequests()).toBe(0);
  });

  it("goes back down when a request fails, however it fails", async () => {
    mockApi({ "GET /bad": () => fail(500, "boom") });
    await apiFetch("/bad").catch(() => undefined);
    expect(pendingRequests()).toBe(0);

    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    await apiFetch("/x").catch(() => undefined);
    expect(pendingRequests()).toBe(0);
  });
});
