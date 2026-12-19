import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import {
  createSystemMatcher,
  formatGameTitle,
  normalizeForMatch,
  type GameLogMonthlyCount,
  type GameSystem,
  type PublicGameDetail,
  type PublicGameVoter,
  type TelegramGameSummary,
} from "@ttrpg-club/shared";
import { ddb, Tables, scanAll } from "../../lib/dynamo.js";
import { shouldAnonymizeFor } from "../../lib/settings.js";
import { getNicknamer } from "../../lib/nicknames.js";
import { formatTelegramDisplayName } from "../../lib/telegramAuth.js";
import { fetchVotesByPoll, fetchVotesForPoll, summarize, type PollRecord } from "./telegramGames.js";
import { getUser } from "../../lib/users.js";
import { requireAdmin } from "../../lib/auth.js";
import { HttpError, json } from "../../lib/response.js";
import { optionalText, parseJsonBody } from "../../lib/request.js";

/**
 * The public site's Game Log — every session from every player, unlike the Telegram
 * Mini App's per-user "My Games" screens. No auth required.
 *
 * The anonymize toggle applies to *players*, not game masters. A GM runs public
 * sessions on the club's behalf and their name is part of why someone joins, so
 * gmDisplayName always shows; individual voters stay behind generated nicknames for
 * logged-out visitors.
 */

const DEFAULT_LIMIT = 15;
const MAX_LIMIT = 100;

function parseLimit(raw: string | undefined): number {
  const n = raw ? parseInt(raw, 10) : DEFAULT_LIMIT;
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

function parseOffset(raw: string | undefined): number {
  const n = raw ? parseInt(raw, 10) : 0;
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

type SortBy = "date" | "gm" | "system" | "score";

function parseSortBy(raw: string | undefined): SortBy {
  return raw === "gm" || raw === "system" || raw === "score" ? raw : "date";
}
function parseSortDir(raw: string | undefined): 1 | -1 {
  return raw === "asc" ? 1 : -1;
}
function parseScoreBound(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

const MAX_SEARCH_LENGTH = 100;

/**
 * The words of a title search. Normalized the way the system matcher normalizes titles, so
 * case, diacritics and punctuation can't make a search miss ("mork borg" finds "Mörk Borg").
 */
function searchWords(raw: string | undefined): string[] {
  return normalizeForMatch((raw ?? "").slice(0, MAX_SEARCH_LENGTH)).split(" ").filter(Boolean);
}

/** True when every search word appears somewhere in the game's displayed title, in any order. */
function matchesSearch(questionText: string, words: string[]): boolean {
  if (words.length === 0) return true;
  const title = normalizeForMatch(formatGameTitle(questionText));
  return words.every((word) => title.includes(word));
}

function withinRange(createdAt: string, from: string | null, to: string | null): boolean {
  const date = createdAt.slice(0, 10);
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

/** Tallies every game passed in (not just the current page) by "YYYY-MM" — sorted
 * oldest-first for a natural left-to-right chart. Takes whatever's already been
 * filtered, so the chart reflects the same games the rest of the response does. */
function gamesPerMonth(games: { createdAt: string }[]): GameLogMonthlyCount[] {
  const counts = new Map<string, number>();
  for (const game of games) {
    const month = game.createdAt.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([month, count]) => ({ month, count }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

/** Value used to order by `sortBy`, plus whether the game even has one — a game with
 * no GM or no matched system sinks to the bottom regardless of sort direction, since
 * there's nothing meaningful to alphabetize an absence against. */
function sortValue(
  game: TelegramGameSummary,
  sortBy: SortBy,
  matchSystem: ((questionText: string) => string | null) | null,
  systemNameById: Map<string, string>
): { key: string | number; missing: boolean } {
  switch (sortBy) {
    case "gm":
      return { key: game.gmDisplayName, missing: game.gmDisplayName === "—" };
    case "system": {
      const systemId = matchSystem?.(game.questionText) ?? null;
      const name = systemId ? (systemNameById.get(systemId) ?? "") : "";
      return { key: name, missing: systemId === null };
    }
    case "score":
      return { key: game.averageScore ?? 0, missing: game.averageScore === null };
    default:
      return { key: game.createdAt, missing: false };
  }
}

export async function listGameLog(event: APIGatewayProxyEventV2) {
  const limit = parseLimit(event.queryStringParameters?.limit);
  const offset = parseOffset(event.queryStringParameters?.offset);
  const sortBy = parseSortBy(event.queryStringParameters?.sortBy);
  const dir = parseSortDir(event.queryStringParameters?.sortDir);
  const from = event.queryStringParameters?.from || null;
  const to = event.queryStringParameters?.to || null;
  const gmUserIdParam = event.queryStringParameters?.gmUserId;
  const gmUserId = gmUserIdParam ? Number(gmUserIdParam) : null;
  const systemIdFilter = event.queryStringParameters?.systemId || null;
  const minScore = parseScoreBound(event.queryStringParameters?.minScore);
  const maxScore = parseScoreBound(event.queryStringParameters?.maxScore);
  const hasGm = event.queryStringParameters?.hasGm;
  const words = searchWords(event.queryStringParameters?.q);

  // No index sorts telegram_rating_polls by createdAt, so this Scan is unavoidable —
  // same tradeoff getTelegramGamesAll already accepts at this club's scale (small
  // items, no votes attached).
  const needSystems = sortBy === "system" || systemIdFilter !== null;
  const [allPolls, systems] = await Promise.all([
    scanAll<PollRecord>(Tables.telegramRatingPolls()),
    needSystems ? scanAll<GameSystem>(Tables.gameSystems()) : Promise.resolve<GameSystem[]>([]),
  ]);
  const matchSystem = needSystems ? createSystemMatcher(systems) : null;
  const systemNameById = new Map(systems.map((s) => [s.systemId, s.name]));

  const polls = allPolls.filter((p) => withinRange(p.createdAt, from, to) && matchesSearch(p.questionText, words));

  // Votes only feed a game's score and player count. Date/GM/system ordering and filtering
  // come from the poll record itself, so unless the request sorts or filters by score,
  // votes are fetched for the requested page alone. When it does need every game's votes
  // they come from one shared Scan (see fetchVotesByPoll) — a Query per poll took ~2s
  // once the club had a couple of hundred.
  const needsAllVotes = sortBy === "score" || minScore !== undefined || maxScore !== undefined;
  const votesByPoll = needsAllVotes ? await fetchVotesByPoll() : null;
  const allGames = polls.map((poll) => summarize(poll, votesByPoll?.get(poll.pollId) ?? [], null));

  let filtered = allGames;
  if (minScore !== undefined) filtered = filtered.filter((g) => g.averageScore !== null && g.averageScore >= minScore);
  if (maxScore !== undefined) filtered = filtered.filter((g) => g.averageScore !== null && g.averageScore <= maxScore);
  if (hasGm === "false") filtered = filtered.filter((g) => g.gmDisplayName === "—");
  else if (hasGm === "true") filtered = filtered.filter((g) => g.gmDisplayName !== "—");
  if (gmUserId !== null && Number.isFinite(gmUserId)) {
    filtered = filtered.filter((g) => g.gmUserId === String(gmUserId));
  }
  if (systemIdFilter && matchSystem) {
    filtered = filtered.filter((g) => matchSystem(g.questionText) === systemIdFilter);
  }

  const sorted = filtered.slice().sort((a, b) => {
    const av = sortValue(a, sortBy, matchSystem, systemNameById);
    const bv = sortValue(b, sortBy, matchSystem, systemNameById);
    if (av.missing !== bv.missing) return av.missing ? 1 : -1;
    if (typeof av.key === "number" && typeof bv.key === "number") return (av.key - bv.key) * dir;
    return String(av.key).localeCompare(String(bv.key)) * dir;
  });
  let page = sorted.slice(offset, offset + limit);
  if (!needsAllVotes) {
    const pollById = new Map(polls.map((poll) => [poll.pollId, poll]));
    page = await Promise.all(
      page.map(async (game) => summarize(pollById.get(game.pollId)!, await fetchVotesForPoll(game.pollId), null))
    );
  }

  return json(200, {
    games: page,
    hasMore: offset + limit < sorted.length,
    gamesPerMonth: gamesPerMonth(sorted),
  });
}

export async function getGameLogDetail(event: APIGatewayProxyEventV2) {
  const pollId = event.pathParameters?.pollId;
  if (!pollId) throw new HttpError(400, "Missing pollId");

  const pollResult = await ddb.send(
    new GetCommand({ TableName: Tables.telegramRatingPolls(), Key: { pollId } })
  );
  const poll = pollResult.Item as PollRecord | undefined;
  if (!poll) throw new HttpError(404, "Game not found");

  const votes = await fetchVotesForPoll(pollId);
  const anonymize = await shouldAnonymizeFor(event);
  const nickname = anonymize ? await getNicknamer() : null;

  const summary = summarize(poll, votes, null);
  const voters: PublicGameVoter[] = votes
    .slice()
    .sort((a, b) => b.rating - a.rating)
    .map((v) => ({
      displayName: nickname
        ? nickname(v.telegramUserId)
        : formatTelegramDisplayName({ firstName: v.firstName, lastName: v.lastName, username: v.username }),
      rating: v.rating,
      answeredAt: v.answeredAt,
    }));

  const game: PublicGameDetail = { ...summary, voters };
  return json(200, { game });
}

const MAX_TITLE_LENGTH = 200;

interface UpdateGameInput {
  questionText?: string;
  /** A `users` table userId to set as GM, or `null` to clear the GM entirely. */
  gmUserId?: string | null;
}

/**
 * Admin-only fix-up for two things the bot can't get right on its own: a title with a
 * typo, and a poll with no GM at all — historical polls backfilled from Telegram chat
 * history before a matching `/rate` command could be found (see
 * ttrpg_poll_bot/scripts/backfill_historical_polls.py) simply have no creator fields.
 * There's no `creatorUserId` foreign key to keep consistent — the poll just carries a
 * copy of the GM's name, exactly as bot/Mini-App poll creation already does.
 */
export async function updateGame(event: APIGatewayProxyEventV2) {
  await requireAdmin(event);
  const pollId = event.pathParameters?.pollId;
  if (!pollId) throw new HttpError(400, "Missing pollId");
  const body = parseJsonBody(event) as UpdateGameInput;

  const existing = (
    await ddb.send(new GetCommand({ TableName: Tables.telegramRatingPolls(), Key: { pollId } }))
  ).Item as PollRecord | undefined;
  if (!existing) throw new HttpError(404, "Game not found");

  const poll: PollRecord = { ...existing };

  const questionText = optionalText(body.questionText, "questionText", 5000);
  if (questionText !== undefined) {
    const title = questionText.slice(0, MAX_TITLE_LENGTH);
    if (!title) throw new HttpError(400, "questionText cannot be empty");
    poll.questionText = title;
  }

  if (body.gmUserId !== undefined && body.gmUserId !== null && typeof body.gmUserId !== "string") {
    throw new HttpError(400, "gmUserId must be a user id or null");
  }
  if (body.gmUserId !== undefined) {
    if (body.gmUserId === null) {
      delete poll.creatorUserId;
      delete poll.creatorFirstName;
      delete poll.creatorLastName;
      delete poll.creatorUsername;
    } else {
      const gm = await getUser(body.gmUserId);
      poll.creatorUserId = Number(gm.userId);
      poll.creatorFirstName = gm.firstName;
      poll.creatorLastName = gm.lastName;
      delete poll.creatorUsername;
    }
  }

  await ddb.send(new PutCommand({ TableName: Tables.telegramRatingPolls(), Item: poll }));
  const votes = await fetchVotesForPoll(pollId);
  return json(200, { game: summarize(poll, votes, null) });
}

/** Every row hanging off a game in a table keyed by `pollId` — paged, since one Query returns at most 1MB. */
async function queryByPoll(tableName: string, pollId: string): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let exclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const result = await ddb.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: "pollId = :pollId",
        ExpressionAttributeValues: { ":pollId": pollId },
        ExclusiveStartKey: exclusiveStartKey,
      })
    );
    items.push(...((result.Items ?? []) as Record<string, unknown>[]));
    exclusiveStartKey = result.LastEvaluatedKey;
  } while (exclusiveStartKey);
  return items;
}

/**
 * Admin-only: removes a game that was created by mistake, along with its votes, written
 * feedback and comments. XP, levels and achievements already awarded to players are left
 * alone — those are the poll bot's records, not derived from this game on the fly.
 *
 * The poll row goes last. If something fails halfway the game is still listed and the
 * delete can simply be repeated, instead of leaving votes behind a poll that no longer
 * exists. (The Lambda has DeleteItem but not BatchWriteItem, hence one call per row.)
 */
export async function deleteGame(event: APIGatewayProxyEventV2) {
  await requireAdmin(event);
  const pollId = event.pathParameters?.pollId;
  if (!pollId) throw new HttpError(400, "Missing pollId");

  const existing = (
    await ddb.send(new GetCommand({ TableName: Tables.telegramRatingPolls(), Key: { pollId } }))
  ).Item;
  if (!existing) throw new HttpError(404, "Game not found");

  const votesTable = Tables.telegramRatingVotes();
  const feedbackTable = Tables.telegramFeedback();
  const commentsTable = Tables.gameComments();
  const [votes, feedback, comments] = await Promise.all([
    queryByPoll(votesTable, pollId),
    queryByPoll(feedbackTable, pollId),
    queryByPoll(commentsTable, pollId),
  ]);

  await Promise.all([
    ...votes.map((v) =>
      ddb.send(new DeleteCommand({ TableName: votesTable, Key: { pollId, telegramUserId: v.telegramUserId } }))
    ),
    ...feedback.map((f) =>
      ddb.send(new DeleteCommand({ TableName: feedbackTable, Key: { pollId, feedbackId: f.feedbackId } }))
    ),
    ...comments.map((c) =>
      ddb.send(new DeleteCommand({ TableName: commentsTable, Key: { pollId, commentId: c.commentId } }))
    ),
  ]);
  await ddb.send(new DeleteCommand({ TableName: Tables.telegramRatingPolls(), Key: { pollId } }));

  return json(204, {});
}
