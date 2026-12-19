import { createHash, createHmac } from "node:crypto";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2, Context } from "aws-lambda";
import { afterEach, beforeEach, vi } from "vitest";
import { handler } from "../src/handlers/api";
import { ddb } from "../src/lib/dynamo";
import { resetVotesCache } from "../src/handlers/resources/telegramGames";
import { resetMembershipCache } from "../src/lib/auth";
import { signSession } from "../src/lib/session";
import { FakeDynamo } from "./fakeDynamo";
import { CLUB_CHAT_ID, FakeTelegram, TEST_BOT_TOKEN } from "./fakeTelegram";

export { CLUB_CHAT_ID, TEST_BOT_TOKEN };

/** The one admin in the test env's allowlist (ADMIN_TELEGRAM_IDS, see setup.ts). */
export const ADMIN_ID = 999;

export interface Response {
  status: number;
  // The API's JSON, untyped on purpose: each test asserts on the part it cares about.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Record<string, string | number | boolean>;
}

export interface CallOptions {
  /** `{pollId}`-style path parameters, as API Gateway extracts them. */
  params?: Record<string, string>;
  query?: Record<string, string>;
  /** Serialized with JSON.stringify unless it's already a string (to send malformed JSON). */
  body?: unknown;
  /** A session token, sent as `Authorization: Bearer …`. */
  token?: string;
  origin?: string;
}

/** Runs one request through the real API router, exactly as API Gateway would hand it over. */
export async function call(routeKey: string, options: CallOptions = {}): Promise<Response> {
  return invoke(handler, routeKey, options);
}

export async function invoke(
  apiHandler: typeof handler,
  routeKey: string,
  options: CallOptions = {}
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.origin) headers.origin = options.origin;

  const event = {
    routeKey,
    pathParameters: options.params,
    queryStringParameters: options.query,
    headers,
    body:
      options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body),
  } as unknown as APIGatewayProxyEventV2;

  const result = (await apiHandler(event, {} as Context, () => undefined)) as APIGatewayProxyStructuredResultV2;
  return {
    status: result.statusCode ?? 0,
    body: result.body ? JSON.parse(result.body) : undefined,
    headers: (result.headers ?? {}) as Response["headers"],
  };
}

// The fakes of the test file that is running, so tokenFor can put its user in the chat.
let activeTelegram: FakeTelegram | undefined;

/**
 * A real session token for a user, signed with the test bot token like the login endpoint
 * does. The user is also made a member of the (fake) club chat, because that is how every
 * real session starts and the API re-checks it; pass `inChat: false` for someone who isn't.
 */
export function tokenFor(userId: number | string, name = "Test User", options: { inChat?: boolean } = {}): Promise<string> {
  if (options.inChat !== false) activeTelegram?.addMember(Number(userId));
  return signSession(String(userId), name);
}

export const adminToken = () => tokenFor(ADMIN_ID, "Admin Adminovych");

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** A Telegram Login Widget payload with a valid signature, as the website's login sends it. */
export function signedLoginPayload(
  user: { id: number; first_name: string; last_name?: string; username?: string; photo_url?: string },
  authDate = nowSeconds()
): Record<string, unknown> {
  const fields: Record<string, string | number> = { ...user, auth_date: authDate };
  const dataCheckString = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join("\n");
  const secret = createHash("sha256").update(TEST_BOT_TOKEN).digest();
  const hash = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  return { ...fields, hash };
}

/** Mini App `initData` with a valid signature, as Telegram hands it to the web app. */
export function signedInitData(
  user: { id: number; first_name: string; last_name?: string; username?: string },
  authDate = nowSeconds()
): string {
  const params = new URLSearchParams({ query_id: "AAH-test", user: JSON.stringify(user), auth_date: String(authDate) });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(TEST_BOT_TOKEN).digest();
  params.set("hash", createHmac("sha256", secret).update(dataCheckString).digest("hex"));
  return params.toString();
}

/**
 * A second, independent copy of the API whose module-level config (env read at import
 * time, like DEV_LOGIN_SECRET) differs — with the same fakes wired in. The module cache
 * is reset first, so the copy's own DynamoDB client has to be faked again here.
 */
export async function freshApi(env: Record<string, string>, db: FakeDynamo): Promise<typeof handler> {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { ddb: freshDdb } = await import("../src/lib/dynamo");
  vi.spyOn(freshDdb, "send").mockImplementation(((command: never) => db.send(command)) as never);
  return (await import("../src/handlers/api")).handler;
}

/**
 * Installs the fakes for every test in the calling file: DynamoDB, SSM (bot token and
 * club chat id) and the Telegram Bot API. State is wiped before each test.
 */
export function useBackendFakes(): { db: FakeDynamo; telegram: FakeTelegram } {
  const db = new FakeDynamo();
  const telegram = new FakeTelegram();

  beforeEach(() => {
    db.reset();
    telegram.reset();
    activeTelegram = telegram;
    resetMembershipCache();
    resetVotesCache();
    vi.spyOn(ddb, "send").mockImplementation(((command: never) => db.send(command)) as never);
    vi.spyOn(SSMClient.prototype, "send").mockImplementation((async (command: unknown) => {
      if (!(command instanceof GetParameterCommand)) throw new Error("FakeSsm: only GetParameter is supported");
      const name = command.input.Name;
      if (name === "/telegram/poll_bot/token") return { Parameter: { Value: TEST_BOT_TOKEN } };
      if (name === process.env.TELEGRAM_CLUB_CHAT_ID_PARAM) return { Parameter: { Value: String(CLUB_CHAT_ID) } };
      throw new Error(`FakeSsm: no parameter "${name}"`);
    }) as never);
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => telegram.handle(String(url), init));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  return { db, telegram };
}
