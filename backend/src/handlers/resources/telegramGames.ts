import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { GetCommand, QueryCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import type { TelegramGameDetail, TelegramGameSummary, TelegramGameVoter } from "@ttrpg-club/shared";
import { ddb, scanAll, Tables } from "../../lib/dynamo.js";
import { requireClubMember } from "../../lib/auth.js";
import { formatTelegramDisplayName } from "../../lib/telegramAuth.js";
import { HttpError, json } from "../../lib/response.js";
import { parseJsonBody } from "../../lib/request.js";

export interface PollRecord {
  pollId: string;
  questionText: string;
  createdAt: string;
  creatorUserId?: number;
  creatorFirstName?: string;
  creatorLastName?: string;
  creatorUsername?: string;
}

export interface VoteRecord {
  pollId: string;
  telegramUserId: number;
  rating: number;
  firstName: string;
  lastName: string;
  username: string;
  answeredAt: string;
}

export async function fetchVotesForPoll(pollId: string): Promise<VoteRecord[]> {
  const result = await ddb.send(
    new QueryCommand({
      TableName: Tables.telegramRatingVotes(),
      KeyConditionExpression: "pollId = :pollId",
      ExpressionAttributeValues: { ":pollId": pollId },
    })
  );
  return (result.Items ?? []) as VoteRecord[];
}

/**
 * How long the club's votes are reused. Every vote is written by the poll bot, never by
 * this API, so nothing here can tell when one arrives — a minute is the longest a new
 * rating takes to show up in the lists below. (Public pages are cached by browsers for
 * a minute anyway.)
 */
const VOTES_CACHE_MS = 60_000;

interface VotesSnapshot {
  all: readonly VoteRecord[];
  byPoll: ReadonlyMap<string, readonly VoteRecord[]>;
}

let snapshot: { loadedAt: number; loading: Promise<VotesSnapshot> } | undefined;

/**
 * Every vote of every game, read with ONE Scan instead of a Query per game, and reused
 * for a minute — however many people ask in that time. Concurrent first requests share
 * the one read, and a failed read is never kept. The result is shared: callers must not
 * change it. Single-game reads (a game's own page, its voters) still use
 * fetchVotesForPoll, which is always fresh.
 */
function loadVotes(): Promise<VotesSnapshot> {
  if (snapshot && Date.now() - snapshot.loadedAt < VOTES_CACHE_MS) return snapshot.loading;

  const loading = scanAll<VoteRecord>(Tables.telegramRatingVotes()).then((all) => {
    const byPoll = new Map<string, VoteRecord[]>();
    for (const vote of all) {
      const forPoll = byPoll.get(vote.pollId);
      if (forPoll) forPoll.push(vote);
      else byPoll.set(vote.pollId, [vote]);
    }
    return { all, byPoll };
  });
  const entry = { loadedAt: Date.now(), loading };
  snapshot = entry;
  loading.catch(() => {
    if (snapshot === entry) snapshot = undefined;
  });
  return loading;
}

/** All votes, as one list (for totals across games). Shared — don't change it. */
export async function fetchAllVotes(): Promise<readonly VoteRecord[]> {
  return (await loadVotes()).all;
}

/** All votes grouped by game; a game nobody rated has no entry. Shared — don't change it. */
export async function fetchVotesByPoll(): Promise<ReadonlyMap<string, readonly VoteRecord[]>> {
  return (await loadVotes()).byPoll;
}

/** For tests: forget the votes that were read. */
export function resetVotesCache(): void {
  snapshot = undefined;
}

/** `callerUserId` is null for a public (non-Telegram) caller, who has no "my rating" of their own. */
export function summarize(poll: PollRecord, votes: readonly VoteRecord[], callerUserId: number | null): TelegramGameSummary {
  const ratings = votes.map((v) => v.rating);
  const averageScore = ratings.length ? ratings.reduce((sum, r) => sum + r, 0) / ratings.length : null;
  const myVote = callerUserId !== null ? votes.find((v) => v.telegramUserId === callerUserId) : undefined;

  // Polls created before this feature shipped have no creator fields recorded.
  const gmDisplayName = poll.creatorUserId
    ? formatTelegramDisplayName({
        firstName: poll.creatorFirstName ?? "",
        lastName: poll.creatorLastName,
        username: poll.creatorUsername,
      })
    : "—";

  return {
    pollId: poll.pollId,
    questionText: poll.questionText,
    createdAt: poll.createdAt,
    gmDisplayName,
    gmUserId: poll.creatorUserId !== undefined ? String(poll.creatorUserId) : undefined,
    playerCount: votes.length,
    averageScore,
    myRating: myVote ? myVote.rating : null,
  };
}

function withinRange(createdAt: string, from?: string | null, to?: string | null): boolean {
  const date = createdAt.slice(0, 10);
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

function sortNewestFirst(games: TelegramGameSummary[]): TelegramGameSummary[] {
  return games.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

interface GamesRequestBody {
  initData?: string;
  from?: string;
  to?: string;
}

export async function getTelegramGamesPlayed(event: APIGatewayProxyEventV2) {
  const body = parseJsonBody(event) as GamesRequestBody;
  if (!body.initData) throw new HttpError(400, "initData is required");
  const user = await requireClubMember(body.initData);

  const votesResult = await ddb.send(
    new QueryCommand({
      TableName: Tables.telegramRatingVotes(),
      IndexName: "telegramUserId-index",
      KeyConditionExpression: "telegramUserId = :userId",
      ExpressionAttributeValues: { ":userId": user.id },
    })
  );
  const myVotes = (votesResult.Items ?? []) as VoteRecord[];

  const games = await Promise.all(
    myVotes.map(async (vote) => {
      const poll = (
        await ddb.send(new GetCommand({ TableName: Tables.telegramRatingPolls(), Key: { pollId: vote.pollId } }))
      ).Item as PollRecord | undefined;
      if (!poll) return null;
      // Running a session isn't playing it. GMs routinely rate their own poll, which
      // would otherwise list every session they ran here as well — those belong in
      // "My Games Conducted" only, as on the leaderboard and the statistics page.
      if (poll.creatorUserId === user.id) return null;
      const votes = await fetchVotesForPoll(vote.pollId);
      return summarize(poll, votes, user.id);
    })
  );

  const filtered = games.filter((g): g is TelegramGameSummary => g !== null && withinRange(g.createdAt, body.from, body.to));
  return json(200, { games: sortNewestFirst(filtered) });
}

export async function getTelegramGamesConducted(event: APIGatewayProxyEventV2) {
  const body = parseJsonBody(event) as GamesRequestBody;
  if (!body.initData) throw new HttpError(400, "initData is required");
  const user = await requireClubMember(body.initData);

  const pollsResult = await ddb.send(
    new QueryCommand({
      TableName: Tables.telegramRatingPolls(),
      IndexName: "creatorUserId-index",
      KeyConditionExpression: "creatorUserId = :userId",
      ExpressionAttributeValues: { ":userId": user.id },
    })
  );
  const polls = (pollsResult.Items ?? []) as PollRecord[];

  const games = await Promise.all(
    polls.map(async (poll) => summarize(poll, await fetchVotesForPoll(poll.pollId), user.id))
  );

  const filtered = games.filter((g) => withinRange(g.createdAt, body.from, body.to));
  return json(200, { games: sortNewestFirst(filtered) });
}

export async function getTelegramGamesAll(event: APIGatewayProxyEventV2) {
  const body = parseJsonBody(event) as GamesRequestBody;
  if (!body.initData) throw new HttpError(400, "initData is required");
  const user = await requireClubMember(body.initData);

  // A Scan here is fine at hobby-club scale (dozens/hundreds of sessions total),
  // same tradeoff the website's own getClubStatistics makes over its games table.
  const pollsResult = await ddb.send(new ScanCommand({ TableName: Tables.telegramRatingPolls() }));
  const polls = (pollsResult.Items ?? []) as PollRecord[];

  const votesByPoll = await fetchVotesByPoll();
  const games = polls.map((poll) => summarize(poll, votesByPoll.get(poll.pollId) ?? [], user.id));

  const filtered = games.filter((g) => withinRange(g.createdAt, body.from, body.to));
  return json(200, { games: sortNewestFirst(filtered) });
}

export async function getTelegramGameVoters(event: APIGatewayProxyEventV2) {
  const pollId = event.pathParameters?.pollId;
  if (!pollId) throw new HttpError(400, "Missing pollId");

  const body = parseJsonBody(event) as GamesRequestBody;
  if (!body.initData) throw new HttpError(400, "initData is required");
  const user = await requireClubMember(body.initData);

  const poll = (
    await ddb.send(new GetCommand({ TableName: Tables.telegramRatingPolls(), Key: { pollId } }))
  ).Item as PollRecord | undefined;
  if (!poll) throw new HttpError(404, "Game not found");

  const votes = await fetchVotesForPoll(pollId);
  const voters: TelegramGameVoter[] = votes
    .slice()
    .sort((a, b) => b.rating - a.rating)
    .map((v) => ({
      telegramUserId: v.telegramUserId,
      displayName: formatTelegramDisplayName({ firstName: v.firstName, lastName: v.lastName, username: v.username }),
      rating: v.rating,
      answeredAt: v.answeredAt,
    }));

  const game: TelegramGameDetail = { ...summarize(poll, votes, user.id), voters };
  return json(200, { game });
}
