/**
 * The club's DynamoDB tables as the tests see them: the env var the handlers read
 * (lib/dynamo.ts → Tables), a short table name, and the key schema from aws_infra's
 * dynamodb/ttrpg_club — which keys exist decides what a Query can ask for.
 */
export interface TableSchema {
  name: string;
  hash: string;
  range?: string;
  /** Global secondary indexes: index name → the attribute it's keyed on. */
  indexes?: Record<string, string>;
}

export const TABLE_ENV = {
  TABLE_USERS: { name: "users", hash: "userId" },
  TABLE_SIGNUP_REQUESTS: { name: "signup_requests", hash: "requestId", indexes: { "status-index": "status" } },
  TABLE_GAME_SYSTEMS: { name: "game_systems", hash: "systemId" },
  TABLE_GAME_COMMENTS: { name: "game_comments", hash: "pollId", range: "commentId" },
  TABLE_CLUB_MEDIA: { name: "club_media", hash: "mediaId" },
  TABLE_SETTINGS: { name: "settings", hash: "pk" },
  TABLE_TELEGRAM_RATING_VOTES: {
    name: "rating_votes",
    hash: "pollId",
    range: "telegramUserId",
    indexes: { "telegramUserId-index": "telegramUserId" },
  },
  TABLE_TELEGRAM_RATING_POLLS: {
    name: "rating_polls",
    hash: "pollId",
    indexes: { "creatorUserId-index": "creatorUserId" },
  },
  TABLE_TELEGRAM_FEEDBACK: { name: "feedback", hash: "pollId", range: "feedbackId" },
  TABLE_TELEGRAM_XP_LEDGER: { name: "xp_ledger", hash: "telegramUserId", range: "sourceId" },
  TABLE_TELEGRAM_PLAYER_LEVEL: { name: "player_level", hash: "telegramUserId" },
  TABLE_TELEGRAM_ACHIEVEMENTS: { name: "achievements", hash: "telegramUserId", range: "achievementId" },
} satisfies Record<string, TableSchema>;

export type TableName = (typeof TABLE_ENV)[keyof typeof TABLE_ENV]["name"];

export const SCHEMAS: Record<string, TableSchema> = Object.fromEntries(
  Object.values(TABLE_ENV).map((schema: TableSchema) => [schema.name, schema])
);
