import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { ulid } from "ulid";
import { GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type {
  TelegramAchievementStatus,
  TelegramFeedbackEligibility,
  TelegramFeedbackEligibilityRequest,
  TelegramFeedbackForGame,
  TelegramFeedbackItem,
  TelegramFeedbackSubmission,
  TelegramRecentRating,
  TelegramUserStats,
} from "@ttrpg-club/shared";
import {
  ACHIEVEMENTS,
  formatGameTitle,
  LEVEL_THRESHOLDS,
  LEVEL_TITLES,
  POLL_RATING_MAX,
  POLL_RATING_MIN,
} from "@ttrpg-club/shared";
import { ddb, Tables } from "../../lib/dynamo.js";
import { formatTelegramDisplayName, verifyTelegramInitData } from "../../lib/telegramAuth.js";
import { HttpError, json } from "../../lib/response.js";
import { optionalText, parseJsonBody, requiredText } from "../../lib/request.js";
import type { PollRecord } from "./telegramGames.js";

const RECENT_RATINGS_LIMIT = 10;
/** The GM gets this as a Telegram DM, which is capped at 4096 characters including our own framing. */
const MAX_FEEDBACK_TEXT_LENGTH = 2000;

interface PlayerLevelRow {
  level?: number;
  currentXp?: number;
  totalXp?: number;
  gamesPlayed?: number;
  feedbackGiven?: number;
}

/** XP is only ever awarded by ttrpg_poll_bot — this is a read-only lookup with sensible defaults for a player who hasn't earned any XP yet. */
async function getPlayerLevelRow(telegramUserId: number): Promise<Required<PlayerLevelRow>> {
  const result = await ddb.send(
    new GetCommand({ TableName: Tables.telegramPlayerLevel(), Key: { telegramUserId } })
  );
  const item = (result.Item ?? {}) as PlayerLevelRow;
  return {
    level: item.level ?? 1,
    currentXp: item.currentXp ?? 0,
    totalXp: item.totalXp ?? 0,
    gamesPlayed: item.gamesPlayed ?? 0,
    feedbackGiven: item.feedbackGiven ?? 0,
  };
}

export async function getTelegramStats(event: APIGatewayProxyEventV2) {
  const body = parseJsonBody(event) as { initData?: string };
  if (!body.initData) throw new HttpError(400, "initData is required");

  const user = await verifyTelegramInitData(body.initData);
  if (!user) throw new HttpError(401, "Invalid or expired Telegram session");

  const [result, conductedResult] = await Promise.all([
    ddb.send(
      new QueryCommand({
        TableName: Tables.telegramRatingVotes(),
        IndexName: "telegramUserId-index",
        KeyConditionExpression: "telegramUserId = :userId",
        ExpressionAttributeValues: { ":userId": user.id },
      })
    ),
    ddb.send(
      new QueryCommand({
        TableName: Tables.telegramRatingPolls(),
        IndexName: "creatorUserId-index",
        KeyConditionExpression: "creatorUserId = :userId",
        ExpressionAttributeValues: { ":userId": user.id },
        Select: "COUNT",
      })
    ),
  ]);

  const votes = (result.Items ?? []) as {
    pollId: string;
    questionText: string;
    rating: number;
    answeredAt: string;
  }[];

  const totalRatingsGiven = votes.length;
  const averageRatingGiven = totalRatingsGiven
    ? votes.reduce((sum, v) => sum + v.rating, 0) / totalRatingsGiven
    : null;

  const recentRatings: TelegramRecentRating[] = votes
    .slice()
    .sort((a, b) => b.answeredAt.localeCompare(a.answeredAt))
    .slice(0, RECENT_RATINGS_LIMIT)
    .map((v) => ({
      pollId: v.pollId,
      questionText: v.questionText,
      rating: v.rating,
      answeredAt: v.answeredAt,
    }));

  const playerLevel = await getPlayerLevelRow(user.id);
  const levelTitle = LEVEL_TITLES[playerLevel.level - 1];

  const stats: TelegramUserStats = {
    telegramUserId: user.id,
    displayName: formatTelegramDisplayName(user),
    totalRatingsGiven,
    averageRatingGiven,
    recentRatings,
    level: playerLevel.level,
    levelTitle: levelTitle.title,
    levelEmoji: levelTitle.emoji,
    currentXp: playerLevel.currentXp,
    xpForNextLevel: LEVEL_THRESHOLDS[playerLevel.level - 1] ?? null,
    gamesConducted: conductedResult.Count ?? 0,
  };

  return json(200, { stats });
}

/** Poll ids are short Telegram ids; this only stops a client sending something absurd as a key. */
const MAX_ID_LENGTH = 100;

function isValidRating(value: unknown): value is number {
  return typeof value === "number" && value >= POLL_RATING_MIN && value <= POLL_RATING_MAX;
}

/** Has this user cast a rating vote on this poll? Required before they can leave extended feedback. */
async function hasVotedOnPoll(pollId: string, telegramUserId: number): Promise<boolean> {
  const result = await ddb.send(
    new GetCommand({
      TableName: Tables.telegramRatingVotes(),
      Key: { pollId, telegramUserId },
    })
  );
  return Boolean(result.Item);
}

/**
 * Has this user already submitted feedback for this poll? The table's key is
 * pollId + feedbackId (a ulid, not the submitter), so there's no direct GetItem — query
 * the poll's feedback rows (never more than a handful per session) and check in memory,
 * same pattern as fetchVotesForPoll in telegramGames.ts.
 */
async function hasSubmittedFeedback(pollId: string, telegramUserId: number): Promise<boolean> {
  const result = await ddb.send(
    new QueryCommand({
      TableName: Tables.telegramFeedback(),
      KeyConditionExpression: "pollId = :pollId",
      ExpressionAttributeValues: { ":pollId": pollId },
    })
  );
  const items = (result.Items ?? []) as { telegramUserId: number }[];
  return items.some((item) => item.telegramUserId === telegramUserId);
}

/**
 * Lets the Mini App check eligibility before rendering the feedback form, so someone who
 * hasn't voted, or has already submitted feedback, sees an explanatory message instead
 * of a form they'll be rejected from on submit.
 */
export async function getTelegramFeedbackEligibility(event: APIGatewayProxyEventV2) {
  const body = parseJsonBody(event) as Partial<TelegramFeedbackEligibilityRequest>;
  if (!body.initData) throw new HttpError(400, "initData is required");
  const pollId = requiredText(body.pollId, "pollId", MAX_ID_LENGTH);

  const user = await verifyTelegramInitData(body.initData);
  if (!user) throw new HttpError(401, "Invalid or expired Telegram session");

  const [eligible, alreadySubmitted] = await Promise.all([
    hasVotedOnPoll(pollId, user.id),
    hasSubmittedFeedback(pollId, user.id),
  ]);
  const eligibility: TelegramFeedbackEligibility = { eligible, alreadySubmitted };
  return json(200, { eligibility });
}

/**
 * Detailed, mostly-anonymous feedback (four 1-10 ratings + optional free text) left via
 * the Mini App's feedback form — a separate, private channel from the quick /rate poll
 * vote. Stored here purely for the record; the actual delivery to the GM happens via a
 * DynamoDB Stream on this table triggering a notifier Lambda in ttrpg_poll_bot (which
 * DMs the GM, revealing the submitter's identity only if they opted in).
 */
export async function postTelegramFeedback(event: APIGatewayProxyEventV2) {
  const body = parseJsonBody(event) as Partial<TelegramFeedbackSubmission>;
  if (!body.initData) throw new HttpError(400, "initData is required");
  const pollId = requiredText(body.pollId, "pollId", MAX_ID_LENGTH);
  const feedbackText = optionalText(body.feedbackText, "feedbackText", MAX_FEEDBACK_TEXT_LENGTH) ?? "";
  if (
    !isValidRating(body.adventureRating) ||
    !isValidRating(body.tableRating) ||
    !isValidRating(body.gmRating) ||
    !isValidRating(body.selfRating)
  ) {
    throw new HttpError(400, `Ratings must be between ${POLL_RATING_MIN} and ${POLL_RATING_MAX}`);
  }

  const user = await verifyTelegramInitData(body.initData);
  if (!user) throw new HttpError(401, "Invalid or expired Telegram session");

  if (!(await hasVotedOnPoll(pollId, user.id))) {
    throw new HttpError(403, "You must vote on this session before leaving extended feedback");
  }
  if (await hasSubmittedFeedback(pollId, user.id)) {
    throw new HttpError(409, "You have already submitted feedback for this session");
  }

  await ddb.send(
    new PutCommand({
      TableName: Tables.telegramFeedback(),
      Item: {
        pollId,
        feedbackId: ulid(),
        telegramUserId: user.id,
        submitterFirstName: user.firstName,
        submitterLastName: user.lastName ?? "",
        submitterUsername: user.username ?? "",
        revealIdentity: Boolean(body.revealIdentity),
        adventureRating: body.adventureRating,
        tableRating: body.tableRating,
        gmRating: body.gmRating,
        selfRating: body.selfRating,
        feedbackText,
        submittedAt: new Date().toISOString(),
      },
    })
  );

  return json(201, { ok: true });
}

interface FeedbackRecord {
  pollId: string;
  feedbackId: string;
  telegramUserId: number;
  submitterFirstName: string;
  submitterLastName: string;
  submitterUsername: string;
  revealIdentity: boolean;
  adventureRating: number;
  tableRating: number;
  gmRating: number;
  selfRating: number;
  feedbackText: string;
  submittedAt: string;
}

/**
 * Every feedback submission left on a session the caller ran, grouped by session
 * (newest first) — sessions with no feedback are left out entirely. A submitter's name
 * is only included when they opted in via revealIdentity at submit time.
 */
export async function getMyFeedback(event: APIGatewayProxyEventV2) {
  const body = parseJsonBody(event) as { initData?: string };
  if (!body.initData) throw new HttpError(400, "initData is required");
  const user = await verifyTelegramInitData(body.initData);
  if (!user) throw new HttpError(401, "Invalid or expired Telegram session");

  const pollsResult = await ddb.send(
    new QueryCommand({
      TableName: Tables.telegramRatingPolls(),
      IndexName: "creatorUserId-index",
      KeyConditionExpression: "creatorUserId = :userId",
      ExpressionAttributeValues: { ":userId": user.id },
    })
  );
  const polls = (pollsResult.Items ?? []) as PollRecord[];

  const games = (
    await Promise.all(
      polls.map(async (poll): Promise<TelegramFeedbackForGame | null> => {
        const feedbackResult = await ddb.send(
          new QueryCommand({
            TableName: Tables.telegramFeedback(),
            KeyConditionExpression: "pollId = :pollId",
            ExpressionAttributeValues: { ":pollId": poll.pollId },
          })
        );
        const items = (feedbackResult.Items ?? []) as FeedbackRecord[];
        if (items.length === 0) return null;

        const feedback: TelegramFeedbackItem[] = items
          .slice()
          .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
          .map((item) => ({
            feedbackId: item.feedbackId,
            submittedAt: item.submittedAt,
            submitterName: item.revealIdentity
              ? formatTelegramDisplayName({
                  firstName: item.submitterFirstName,
                  lastName: item.submitterLastName,
                  username: item.submitterUsername,
                })
              : null,
            adventureRating: item.adventureRating,
            tableRating: item.tableRating,
            gmRating: item.gmRating,
            selfRating: item.selfRating,
            feedbackText: item.feedbackText,
          }));

        return { pollId: poll.pollId, gameTitle: formatGameTitle(poll.questionText), gameCreatedAt: poll.createdAt, feedback };
      })
    )
  ).filter((g): g is TelegramFeedbackForGame => g !== null);

  games.sort((a, b) => b.gameCreatedAt.localeCompare(a.gameCreatedAt));

  return json(200, { games });
}

/**
 * Full achievement catalog merged with the caller's own unlock status. Achievements are
 * only ever awarded by ttrpg_poll_bot (same reasoning as XP — see gamification.ts); this
 * is a read-only merge of the shared ACHIEVEMENTS catalog with telegram_achievements
 * (which ids are unlocked) and telegram_player_level (progress toward a locked one).
 */
export async function getTelegramAchievements(event: APIGatewayProxyEventV2) {
  const body = parseJsonBody(event) as { initData?: string };
  if (!body.initData) throw new HttpError(400, "initData is required");

  const user = await verifyTelegramInitData(body.initData);
  if (!user) throw new HttpError(401, "Invalid or expired Telegram session");

  const [playerLevel, unlockedResult] = await Promise.all([
    getPlayerLevelRow(user.id),
    ddb.send(
      new QueryCommand({
        TableName: Tables.telegramAchievements(),
        KeyConditionExpression: "telegramUserId = :userId",
        ExpressionAttributeValues: { ":userId": user.id },
      })
    ),
  ]);

  const unlockedItems = (unlockedResult.Items ?? []) as { achievementId: string; unlockedAt: string }[];
  const unlockedById = new Map(unlockedItems.map((item) => [item.achievementId, item.unlockedAt]));

  const progressByCategory: Record<TelegramAchievementStatus["category"], number> = {
    gamesPlayed: playerLevel.gamesPlayed,
    feedbackGiven: playerLevel.feedbackGiven,
    level: playerLevel.level,
  };

  const achievements: TelegramAchievementStatus[] = ACHIEVEMENTS.map((achievement) => ({
    id: achievement.id,
    title: achievement.title,
    description: achievement.description,
    emoji: achievement.emoji,
    category: achievement.category,
    tier: achievement.tier,
    threshold: achievement.threshold,
    unlocked: unlockedById.has(achievement.id),
    unlockedAt: unlockedById.get(achievement.id) ?? null,
    progress: progressByCategory[achievement.category],
  }));

  return json(200, { achievements });
}
