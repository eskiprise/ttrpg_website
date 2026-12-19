import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2, Handler } from "aws-lambda";
import { errorResponse, json } from "../lib/response.js";
import { createSignupRequest } from "./resources/signup.js";
import { loginWithTelegram, devLogin } from "./resources/auth.js";
import {
  listGameSystems,
  getGameSystemDetail,
  createGameSystem,
  updateGameSystem,
  deleteGameSystem,
  getGameSystemImageUploadUrl,
} from "./resources/gameSystems.js";
import {
  listMedia,
  getMediaUploadUrl,
  createMediaItem,
  updateMediaItem,
  deleteMediaItem,
} from "./resources/media.js";
import { listGameMasters, getGameMasterDetail } from "./resources/gameMasters.js";
import { listGameLog, getGameLogDetail, updateGame, deleteGame } from "./resources/gameLog.js";
import { listComments, postComment, deleteComment } from "./resources/comments.js";
import { getMyProfile, updateMyProfile, getAvatarUploadUrl } from "./resources/profile.js";
import {
  listSignupRequests,
  acknowledgeSignupRequest,
} from "./resources/adminSignup.js";
import { updateAnonymizeToggle } from "./resources/settings.js";
import { listMonthlyPlayers, parseMonth, updateTreasurerSettings } from "./resources/treasurer.js";
import { runMonthlyReport, sendReportToMe, type ReportOutcome } from "./resources/treasurerReport.js";
import { listUsers, updateUserRoles } from "./resources/adminUsers.js";
import { listMembers } from "./resources/members.js";
import { getClubStatistics } from "./resources/statistics.js";
import {
  getMyFeedback,
  getTelegramAchievements,
  getTelegramFeedbackEligibility,
  getTelegramStats,
  postTelegramFeedback,
} from "./resources/telegram.js";
import {
  getTelegramGamesAll,
  getTelegramGamesConducted,
  getTelegramGamesPlayed,
  getTelegramGameVoters,
} from "./resources/telegramGames.js";
import { getTelegramLeaderboard } from "./resources/telegramLeaderboard.js";
import { createTelegramPoll } from "./resources/telegramPolls.js";

type RouteHandler = (
  event: APIGatewayProxyEventV2
) => Promise<APIGatewayProxyStructuredResultV2>;

const routes: Record<string, RouteHandler> = {
  "GET /health": async () => json(200, { ok: true }),

  "POST /signup": createSignupRequest,

  "POST /auth/telegram": loginWithTelegram,

  "GET /game-systems": listGameSystems,
  "GET /game-systems/{systemId}": getGameSystemDetail,
  "POST /admin/game-systems": createGameSystem,
  "POST /admin/game-systems/image-upload-url": getGameSystemImageUploadUrl,
  "PATCH /admin/game-systems/{systemId}": updateGameSystem,
  "DELETE /admin/game-systems/{systemId}": deleteGameSystem,

  "GET /media": async () => listMedia(),
  "POST /admin/media/upload-url": getMediaUploadUrl,
  "POST /admin/media": createMediaItem,
  "PATCH /admin/media/{mediaId}": updateMediaItem,
  "DELETE /admin/media/{mediaId}": deleteMediaItem,

  "GET /game-masters": async () => listGameMasters(),
  "GET /game-masters/{userId}": getGameMasterDetail,

  "GET /game-log": listGameLog,
  "GET /game-log/{pollId}": getGameLogDetail,
  "PATCH /admin/game-log/{pollId}": updateGame,
  "DELETE /admin/game-log/{pollId}": deleteGame,

  "GET /game-log/{pollId}/comments": listComments,
  "POST /game-log/{pollId}/comments": postComment,
  "DELETE /admin/game-log/{pollId}/comments/{commentId}": deleteComment,

  "GET /members": listMembers,
  "GET /statistics": getClubStatistics,

  "GET /me": getMyProfile,
  "PATCH /me/profile": updateMyProfile,
  "POST /me/avatar-upload-url": getAvatarUploadUrl,

  "GET /admin/signup-requests": listSignupRequests,
  "POST /admin/signup-requests/{requestId}/acknowledge": acknowledgeSignupRequest,

  "PATCH /admin/settings/anonymize-toggle": updateAnonymizeToggle,

  "GET /treasurer/players": listMonthlyPlayers,
  "PATCH /treasurer/settings": updateTreasurerSettings,
  "POST /treasurer/report/send-to-me": sendReportToMe,

  "GET /admin/users": listUsers,
  "PATCH /admin/users/{userId}/roles": updateUserRoles,

  "POST /telegram/stats": getTelegramStats,
  "POST /telegram/polls": createTelegramPoll,
  "POST /telegram/feedback": postTelegramFeedback,
  "POST /telegram/feedback/eligibility": getTelegramFeedbackEligibility,
  "POST /telegram/feedback/mine": getMyFeedback,
  "POST /telegram/games/played": getTelegramGamesPlayed,
  "POST /telegram/games/conducted": getTelegramGamesConducted,
  "POST /telegram/games/all": getTelegramGamesAll,
  "POST /telegram/games/{pollId}/voters": getTelegramGameVoters,
  "POST /telegram/leaderboard": getTelegramLeaderboard,
  "POST /telegram/achievements": getTelegramAchievements,

  // Only registered when DEV_LOGIN_SECRET is set — deliberately unset in prod, so
  // this route doesn't exist there at all rather than merely rejecting requests.
  ...(process.env.DEV_LOGIN_SECRET ? { "POST /auth/dev-login": devLogin } : {}),
};

// Comma-separated (Lambda env vars are flat strings, not lists) — set by Terraform
// from cors_allowed_origins. Dev has two real origins (the deployed dev domain and
// localhost:5173 for local development); prod has one.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

/** Reflects the caller's own Origin back only if it's on the allowlist — the correct pattern for supporting more than one allowed origin, since the header must exactly match the requester's Origin. */
function resolveAllowedOrigin(requestOrigin: string | undefined): string {
  if (requestOrigin && ALLOWED_ORIGINS.includes(requestOrigin)) return requestOrigin;
  return ALLOWED_ORIGINS[0] ?? "*";
}

/**
 * Public read-only pages whose answer is the same for every logged-out visitor, so a
 * browser may keep it for a minute instead of asking again — the home page makes four of
 * these calls, and each one scans a table. Not the comments (a visitor who has just
 * posted one expects to see it) and nothing a member or an admin sees.
 */
const PUBLIC_CACHEABLE = new Set([
  "GET /game-systems",
  "GET /game-systems/{systemId}",
  "GET /game-masters",
  "GET /game-masters/{userId}",
  "GET /game-log",
  "GET /game-log/{pollId}",
  "GET /statistics",
  "GET /media",
]);
const PUBLIC_CACHE_SECONDS = 60;

/**
 * What the schedule hands over (an EventBridge rule with a fixed JSON input) in place of
 * an HTTP request. API Gateway never produces an event like this: a request can't set
 * top-level fields on its own event, and only the rule may invoke the function this way.
 * `month` and `force` are for re-running a month by hand from the Lambda console.
 */
export interface ScheduledTask {
  task: "monthlyTreasurerReport";
  month?: string;
  force?: boolean;
}

function isScheduledTask(event: unknown): event is ScheduledTask {
  return typeof event === "object" && event !== null && (event as { task?: unknown }).task === "monthlyTreasurerReport";
}

async function handleHttp(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  let result: APIGatewayProxyStructuredResultV2;
  try {
    const route = routes[event.routeKey];
    result = route ? await route(event) : json(404, { error: `No route for ${event.routeKey}` });
  } catch (err) {
    result = errorResponse(err);
  }

  const cacheable = result.statusCode === 200 && PUBLIC_CACHEABLE.has(event.routeKey);
  // Only the logged-out answer is kept: a member's (real names) is never stored, and a
  // cache must not hand one kind to the other — Vary says the answer depends on both the
  // Authorization header and the Origin it was reflected for.
  const loggedOut = !(event.headers?.authorization ?? event.headers?.Authorization);
  return {
    ...result,
    headers: {
      ...result.headers,
      "Access-Control-Allow-Origin": resolveAllowedOrigin(event.headers?.origin),
      Vary: cacheable ? "Origin, Authorization" : "Origin",
      ...(cacheable && loggedOut && { "Cache-Control": `public, max-age=${PUBLIC_CACHE_SECONDS}` }),
    },
  };
}

export const handler: Handler<
  APIGatewayProxyEventV2 | ScheduledTask,
  APIGatewayProxyStructuredResultV2 | ReportOutcome
> = async (event) => {
  if (isScheduledTask(event)) {
    // Throws when the list reached nobody, so the rule's retry sends it again.
    return runMonthlyReport({
      ...(event.month !== undefined && { month: parseMonth(event.month) }),
      force: event.force === true,
    });
  }
  return handleHttp(event);
};
