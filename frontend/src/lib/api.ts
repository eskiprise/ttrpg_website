import i18n from "../i18n";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";

/** The slowest answer worth waiting for: past this the visitor is better told than left on a spinner. */
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Fired on `window` when the API rejects a session token (401). The auth provider listens
 * and signs the visitor out, so a session that ended — it expired, or its owner left the
 * club chat — sends them to the login page instead of leaving every request failing.
 */
export const AUTH_EXPIRED_EVENT = "auth:expired";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The `name` of an error-like value; by name rather than `instanceof`, which fails across frames and test environments. */
function errorName(error: unknown): string | undefined {
  return typeof error === "object" && error !== null ? (error as { name?: string }).name : undefined;
}

/** True for a request the caller itself cancelled — something to ignore, not to show. */
export function isAbortError(error: unknown): boolean {
  return errorName(error) === "AbortError";
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  token?: string | null;
  /** Lets a page cancel a request it no longer wants — it navigated away, or asked again. */
  signal?: AbortSignal;
}

/**
 * Requests still in flight, across the whole app. lib/settle.ts watches it to tell when a
 * page has everything it asked for — the moment its prerendered HTML can be swapped for
 * the live page, and the moment the prerender step snapshots it.
 */
let pending = 0;
export function pendingRequests(): number {
  return pending;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  pending += 1;
  try {
    return await request<T>(path, options);
  } finally {
    pending -= 1;
  }
}

/** One signal for "the caller cancelled" or "it took too long", whichever comes first. */
function withTimeout(caller?: AbortSignal): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("The request took too long", "TimeoutError")),
    REQUEST_TIMEOUT_MS
  );
  const onCallerAbort = () => controller.abort(caller?.reason);
  if (caller?.aborted) onCallerAbort();
  else caller?.addEventListener("abort", onCallerAbort, { once: true });
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      caller?.removeEventListener("abort", onCallerAbort);
    },
  };
}

async function request<T>(path: string, options: RequestOptions): Promise<T> {
  // Content-Type only when there is a body to describe. Sent on a plain GET it makes the
  // request "non-simple" to the browser, which then asks the API's permission first with a
  // separate OPTIONS request (the API's CORS max-age is 0, so every time) — doubling the
  // round trips of every page a logged-out visitor opens.
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const { signal, done } = withTimeout(options.signal);
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal,
    });

    if (response.status === 204) {
      return undefined as T;
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 && options.token) window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
      throw new ApiError(response.status, data.error ?? response.statusText);
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError || isAbortError(error)) throw error;
    // Anything else is the network (the browser's own wording is English and cryptic) or
    // the timeout above: say so in the site's language.
    throw new ApiError(0, i18n.t(errorName(error) === "TimeoutError" ? "common.timeout" : "common.networkError"));
  } finally {
    done();
  }
}
