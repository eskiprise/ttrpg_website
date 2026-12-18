import { vi } from "vitest";

export interface MockRequest {
  url: URL;
  init?: RequestInit;
  /** The request body, parsed as JSON when it is JSON. */
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- each test knows its own shape
}

type Answer = object | string | number | boolean | null | undefined;

/** What a route answers with — or a function that works it out from the request (it may return a Promise). */
export type Handler = Answer | ((request: MockRequest) => Answer | Failure | Promise<Answer | Failure>);

export interface MockedApi {
  fetch: ReturnType<typeof vi.fn>;
  /** The request lines ("GET /game-systems") sent so far, in order. */
  requests: () => string[];
}

/**
 * Replaces fetch with a tiny fake of the club's API. Keys are "METHOD /path" (no query
 * string); a value is the JSON to answer with, or a function that returns it (or a
 * Promise, to hold a response back). `new ApiError(status, message)`-style answers are
 * `{ status: 404, body: { error: "…" } }` wrapped in `fail()`.
 *
 * A request nobody mocked answers 500 and is listed in `requests()` — so a test that
 * forgot an endpoint fails with something readable instead of reaching a real server.
 */
export function mockApi(routes: Record<string, Handler>): MockedApi {
  const sent: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://api.test");
    const line = `${init?.method ?? "GET"} ${url.pathname}`;
    sent.push(line);

    const route = routes[line];
    if (route === undefined) return json(500, { error: `unmocked request: ${line}` });

    let body: unknown;
    try {
      body = init?.body ? JSON.parse(String(init.body)) : undefined;
    } catch {
      body = init?.body;
    }
    const answer = await abortable(
      (async () => (typeof route === "function" ? await route({ url, init, body }) : route))(),
      init?.signal
    );
    if (answer instanceof Failure) return json(answer.status, answer.body);
    return json(200, answer);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetch: fetchMock, requests: () => sent };
}

/** A promise that rejects with the signal's reason if it is aborted first — as the real fetch does. */
function abortable<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    promise.then(resolve, reject);
  });
}

export class Failure {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    this.status = status;
    this.body = body;
  }
}

/** Answer with an HTTP error: `"GET /x": () => fail(404, "Not found")`. */
export function fail(status: number, message: string): Failure {
  return new Failure(status, { error: message });
}

function json(status: number, body: unknown): Response {
  if (status === 204) return new Response(null, { status });
  return new Response(JSON.stringify(body ?? {}), { status, headers: { "Content-Type": "application/json" } });
}

/** A promise you resolve by hand — to hold an API response back and look at the loading state. */
export function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
