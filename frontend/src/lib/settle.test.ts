import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, mockApi } from "../test/api";

// Fresh module state per test: whether the app has mounted is a module-level flag.
async function load() {
  vi.resetModules();
  const [settle, api] = await Promise.all([import("./settle"), import("./api")]);
  return { ...settle, apiFetch: api.apiFetch };
}

describe("whenPageSettled", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const settled = (promise: Promise<void>) => {
    let done = false;
    void promise.then(() => (done = true));
    return () => done;
  };

  it("waits for the app to mount, even with nothing pending", async () => {
    const { whenPageSettled } = await load();
    const isDone = settled(whenPageSettled());
    await vi.advanceTimersByTimeAsync(1000);
    expect(isDone()).toBe(false);
  });

  it("settles shortly after mount when the API is quiet", async () => {
    const { whenPageSettled, markAppMounted } = await load();
    const isDone = settled(whenPageSettled());
    markAppMounted();
    await vi.advanceTimersByTimeAsync(100);
    expect(isDone()).toBe(false); // it wants a moment of quiet first
    await vi.advanceTimersByTimeAsync(200);
    expect(isDone()).toBe(true);
  });

  it("does not settle while a request is in flight", async () => {
    const { whenPageSettled, markAppMounted, apiFetch } = await load();
    const hold = deferred<unknown>();
    mockApi({ "GET /slow": () => hold.promise });
    markAppMounted();
    const request = apiFetch("/slow");
    const isDone = settled(whenPageSettled());

    await vi.advanceTimersByTimeAsync(2000);
    expect(isDone()).toBe(false);

    hold.resolve({});
    await request;
    await vi.advanceTimersByTimeAsync(300);
    expect(isDone()).toBe(true);
  });

  it("waits through a second request that starts as the first one ends", async () => {
    const { whenPageSettled, markAppMounted, apiFetch } = await load();
    const second = deferred<unknown>();
    mockApi({ "GET /first": () => ({}), "GET /second": () => second.promise });
    markAppMounted();
    const isDone = settled(whenPageSettled());

    await apiFetch("/first");
    await vi.advanceTimersByTimeAsync(60); // less than the quiet period
    const secondRequest = apiFetch("/second"); // Home does this: it fetches again once the login is restored
    await vi.advanceTimersByTimeAsync(1000);
    expect(isDone()).toBe(false);

    second.resolve({});
    await secondRequest;
    await vi.advanceTimersByTimeAsync(300);
    expect(isDone()).toBe(true);
  });

  it("gives up after maxMs rather than wait forever on a hung request", async () => {
    const { whenPageSettled, markAppMounted, apiFetch } = await load();
    mockApi({ "GET /hung": () => new Promise(() => undefined) });
    markAppMounted();
    void apiFetch("/hung");
    const isDone = settled(whenPageSettled(5000));

    await vi.advanceTimersByTimeAsync(4900);
    expect(isDone()).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(isDone()).toBe(true);
  });
});
