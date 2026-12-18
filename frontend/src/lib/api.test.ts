import { afterEach, describe, expect, it, vi } from "vitest";
import { deferred, fail, mockApi } from "../test/api";
import { AUTH_EXPIRED_EVENT, ApiError, apiFetch, isAbortError, pendingRequests } from "./api";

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

  it("describes a body when there is one, and sends no Content-Type when there is not", async () => {
    const api = mockApi({ "GET /game-systems": {}, "DELETE /admin/media/x": {}, "POST /signup": {} });
    await apiFetch("/game-systems");
    await apiFetch("/admin/media/x", { method: "DELETE" });
    await apiFetch("/signup", { method: "POST", body: {} });
    // A GET with this header is a "non-simple" CORS request: the browser asks the API's
    // permission with an extra OPTIONS round trip first, every time (the API's max-age is 0).
    expect(api.fetch.mock.calls[0][1].headers).not.toHaveProperty("Content-Type");
    expect(api.fetch.mock.calls[1][1].headers).not.toHaveProperty("Content-Type");
    expect(api.fetch.mock.calls[2][1].headers).toMatchObject({ "Content-Type": "application/json" });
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

  it("explains a network failure in the site's language instead of the browser's 'Failed to fetch'", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const error = await apiFetch("/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, message: "Немає зв'язку із сервером. Перевірте інтернет і спробуйте ще раз." });
  });
});

describe("apiFetch — cancelling and timing out", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hands fetch a signal, and aborting the caller's signal cancels the request", async () => {
    const api = mockApi({ "GET /slow": () => new Promise(() => undefined) });
    const controller = new AbortController();

    const request = apiFetch("/slow", { signal: controller.signal });
    expect(api.fetch.mock.calls[0][1].signal.aborted).toBe(false);
    controller.abort();

    await expect(request).rejects.toSatisfy(isAbortError);
    expect(api.fetch.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it("does not dress a cancellation up as a network error — the caller needs to tell them apart", async () => {
    mockApi({ "GET /slow": () => new Promise(() => undefined) });
    const controller = new AbortController();
    const request = apiFetch("/slow", { signal: controller.signal });
    controller.abort();
    const error = await request.catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(ApiError);
    expect(isAbortError(error)).toBe(true);
  });

  it("refuses at once when the signal is already aborted", async () => {
    mockApi({ "GET /x": {} });
    const controller = new AbortController();
    controller.abort();
    await expect(apiFetch("/x", { signal: controller.signal })).rejects.toSatisfy(isAbortError);
  });

  it("gives up after 20 seconds and says the server isn't answering", async () => {
    vi.useFakeTimers();
    mockApi({ "GET /hung": () => new Promise(() => undefined) });

    const request = apiFetch("/hung").catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(pendingRequests()).toBe(1); // still waiting
    await vi.advanceTimersByTimeAsync(2);

    const error = await request;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, message: "Сервер не відповідає. Спробуйте ще раз за хвилину." });
    expect(pendingRequests()).toBe(0);
  });

  it("leaves no timer behind once a request has finished", async () => {
    vi.useFakeTimers();
    mockApi({ "GET /fast": {} });
    await apiFetch("/fast");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer behind after a failure either", async () => {
    vi.useFakeTimers();
    mockApi({ "GET /bad": () => fail(500, "boom") });
    await apiFetch("/bad").catch(() => undefined);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("apiFetch — a session the API turns down", () => {
  function watchExpiry() {
    const listener = vi.fn();
    window.addEventListener(AUTH_EXPIRED_EVENT, listener);
    return { listener, stop: () => window.removeEventListener(AUTH_EXPIRED_EVENT, listener) };
  }

  it("announces it when a request that carried a session token gets a 401", async () => {
    mockApi({ "GET /me": () => fail(401, "You are no longer in the club chat") });
    const { listener, stop } = watchExpiry();
    await apiFetch("/me", { token: "abc" }).catch(() => undefined);
    stop();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("says nothing for a 401 on a request with no token, such as a failed login", async () => {
    mockApi({ "POST /auth/telegram": () => fail(401, "Invalid Telegram login payload") });
    const { listener, stop } = watchExpiry();
    await apiFetch("/auth/telegram", { method: "POST", body: {} }).catch(() => undefined);
    stop();
    expect(listener).not.toHaveBeenCalled();
  });

  it.each([403, 404, 500])("says nothing for a %i", async (status) => {
    mockApi({ "GET /x": () => fail(status, "no") });
    const { listener, stop } = watchExpiry();
    await apiFetch("/x", { token: "abc" }).catch(() => undefined);
    stop();
    expect(listener).not.toHaveBeenCalled();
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
