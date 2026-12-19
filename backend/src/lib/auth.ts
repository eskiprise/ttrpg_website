import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { CLUB_MEMBERS_ONLY_ERROR } from "@ttrpg-club/shared";
import { HttpError } from "./response.js";
import { verifySession } from "./session.js";
import { verifyTelegramInitData, type TelegramInitDataUser } from "./telegramAuth.js";
import { getClubChatId, isClubChatMember } from "./telegramBot.js";
import { getUser } from "./users.js";

export interface AuthContext {
  userId: string; // Telegram user id, as a string — the `users` table partition key
  displayName: string;
  isAdmin: boolean;
}

/** Comma-separated Telegram user ids, set by Terraform from an admin allowlist variable. */
const ADMIN_TELEGRAM_IDS = new Set(
  (process.env.ADMIN_TELEGRAM_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
);

/** Exported so login handlers (which mint a session rather than verify one) can report isAdmin without duplicating the allowlist parsing. */
export function isAdminId(userId: string): boolean {
  return ADMIN_TELEGRAM_IDS.has(userId);
}

/**
 * A session is good for 30 days, but the site's logged-in view (real names, comments) is
 * for people who are in the club chat — and leaving the chat shouldn't leave that open for
 * a month. So membership is looked up again, at most this often per member.
 */
const MEMBERSHIP_RECHECK_MS = 10 * 60 * 1000;
/** If Telegram can't be asked, the session is kept (a Telegram outage must not log everyone out) — and Telegram is left alone for this long. */
const MEMBERSHIP_RETRY_MS = 60 * 1000;

const membershipChecks = new Map<string, { member: boolean; until: number }>();

/** For tests: forget what was looked up. */
export function resetMembershipCache(): void {
  membershipChecks.clear();
}

async function isStillInClubChat(userId: string): Promise<boolean> {
  const known = membershipChecks.get(userId);
  if (known && known.until > Date.now()) return known.member;

  try {
    const member = await isClubChatMember(await getClubChatId(), Number(userId));
    membershipChecks.set(userId, { member, until: Date.now() + MEMBERSHIP_RECHECK_MS });
    return member;
  } catch (err) {
    console.error(`Could not re-check chat membership of ${userId}; keeping their session`, err);
    membershipChecks.set(userId, { member: true, until: Date.now() + MEMBERSHIP_RETRY_MS });
    return true;
  }
}

function extractBearerToken(event: APIGatewayProxyEventV2): string | null {
  const header = event.headers?.authorization ?? event.headers?.Authorization;
  if (!header?.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length);
}

/**
 * API Gateway routes are all left unauthenticated (authorization type NONE) so a single
 * Lambda can decide, per-route, whether a caller merely being logged in is required versus
 * needing to distinguish "logged out" from "logged in" for the same public route (e.g. the
 * anonymized Game Log). HTTP API's built-in JWT authorizer can't express that "optional"
 * case, so the Lambda verifies the session token itself instead.
 *
 * isAdmin is evaluated fresh from the allowlist on every call rather than baked into the
 * token at login time, so revoking admin access takes effect immediately instead of
 * waiting out a 30-day session.
 */
export async function requireAuth(
  event: APIGatewayProxyEventV2
): Promise<AuthContext> {
  const token = extractBearerToken(event);
  if (!token) throw new HttpError(401, "Authentication required");

  const payload = await verifySession(token);
  if (!payload) throw new HttpError(401, "Invalid or expired session");

  // Admins are let in whatever the chat says (so nobody can lock themselves out), and a
  // dev-login session was never in the chat to begin with.
  const isAdmin = isAdminId(payload.sub);
  if (!isAdmin && !payload.dev && !(await isStillInClubChat(payload.sub))) {
    throw new HttpError(401, "You are no longer in the club chat");
  }

  return {
    userId: payload.sub,
    displayName: payload.name,
    isAdmin,
  };
}

/**
 * The Mini App's counterpart of requireAuth. Telegram's signed `initData` proves who is
 * asking, but the Mini App can be opened by anyone who finds the bot — and what it serves
 * (every game, who rated it and how, the leaderboards) is the club's, not the public's.
 * So the caller must also be in the club chat; admins are let in whatever the chat says.
 *
 * Membership is looked up the same way as for a website session — at most once per member
 * per ten minutes, and if Telegram can't be asked the caller is let through rather than
 * the whole Mini App going dark during a Telegram outage. (Starting a poll, which writes
 * to the chat itself, asks Telegram every time and fails closed.)
 */
export async function requireClubMember(initData: unknown): Promise<TelegramInitDataUser> {
  if (typeof initData !== "string") throw new HttpError(400, "initData is required");

  const user = await verifyTelegramInitData(initData);
  if (!user) throw new HttpError(401, "Invalid or expired Telegram session");

  const userId = String(user.id);
  if (!isAdminId(userId) && !(await isStillInClubChat(userId))) {
    throw new HttpError(403, CLUB_MEMBERS_ONLY_ERROR);
  }
  return user;
}

export async function requireAdmin(
  event: APIGatewayProxyEventV2
): Promise<AuthContext> {
  const auth = await requireAuth(event);
  if (!auth.isAdmin) {
    throw new HttpError(403, "Admin access required");
  }
  return auth;
}

/**
 * The treasurer collects the money for the month's games, so they see who played. An admin
 * may too. The role lives on the member's row and is read on every call (not baked into
 * the session), so taking it away works at once.
 */
export async function requireTreasurer(
  event: APIGatewayProxyEventV2
): Promise<AuthContext> {
  const auth = await requireAuth(event);
  if (auth.isAdmin) return auth;

  let isTreasurer = false;
  try {
    isTreasurer = (await getUser(auth.userId)).roles?.includes("treasurer") ?? false;
  } catch (err) {
    // No row yet is the same as no role; any other failure is a real error.
    if (!(err instanceof HttpError && err.statusCode === 404)) throw err;
  }
  if (!isTreasurer) throw new HttpError(403, "Treasurer access required");
  return auth;
}

/** For public routes that behave differently when a caller happens to be logged in. */
export async function optionalAuth(
  event: APIGatewayProxyEventV2
): Promise<AuthContext | null> {
  try {
    return await requireAuth(event);
  } catch {
    return null;
  }
}
