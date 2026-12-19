import type { AchievementCategory, AchievementTier } from "./gamification";

export type Role = "player" | "dm" | "treasurer" | "admin";

/**
 * What the API answers a Telegram user who is not in the club chat. A constant so the
 * Mini App can recognise it and say so in its own words instead of showing it raw.
 */
export const CLUB_MEMBERS_ONLY_ERROR = "Only members of the club chat can use the Mini App";

export const POLL_RATING_MIN = 1;
export const POLL_RATING_MAX = 10;

export interface User {
  userId: string; // Telegram user id, as a string
  firstName: string;
  lastName: string;
  /** Not collected via Telegram login — only ever set for a record created via the old signup flow. */
  email?: string;
  telegramOrViberContact: string;
  roles: Role[];
  bio?: string;
  profilePictureUrl?: string;
  createdAt: string;
  /**
   * Counts the writes to this row (absent on a row nobody has changed since this was added).
   * A write only goes through if it is still the version it was made from — see updateUser
   * in the backend — so two people editing the same user can't silently undo each other.
   */
  version?: number;
}

export type PublicUserSummary = Pick<
  User,
  "userId" | "firstName" | "lastName" | "profilePictureUrl" | "roles"
>;

export interface PublicGameMaster {
  userId: string;
  firstName: string;
  lastName: string;
  bio: string;
  profilePictureUrl: string | null;
}

/** APPROVED/REJECTED are legacy values from the Cognito era — rows may still carry them. */
export type SignupRequestStatus = "PENDING" | "ACKNOWLEDGED" | "APPROVED" | "REJECTED";

export interface SignupRequest {
  requestId: string;
  firstName: string;
  lastName?: string;
  /** No longer collected — only present on older requests. */
  email?: string;
  /** At least one of telegramOrViberContact / phone is always present. */
  telegramOrViberContact?: string;
  phone?: string;
  status: SignupRequestStatus;
  createdAt: string;
  acknowledgedAt?: string;
  /** Display name of the admin who acknowledged it. */
  acknowledgedBy?: string;
}

export interface GameSystem {
  systemId: string;
  name: string;
  description: string;
  displayIndex: number;
  /**
   * Other spellings GMs use for this system in poll titles ("Каїрн" for Cairn) — see
   * createSystemMatcher in gameSystems.ts. The name itself always counts; don't repeat it.
   */
  aliases?: string[];
  /** Cover art / book cover, served from the avatars CDN like profile pictures. */
  imageUrl?: string;
  /**
   * The system page's URL segment (/game-systems/<slug>), once fixed: set at creation
   * and on the first admin save, so renaming a system doesn't move its page. Until then
   * it's derived from the name — read the effective one from GameSystemWithCount.slug.
   */
  slug?: string;
  /** Slugs this system's page used to have; their URLs redirect to the current one. */
  previousSlugs?: string[];
}

/** A system plus how many rated sessions were played in it (polls matched by title). */
export interface GameSystemWithCount extends GameSystem {
  sessionCount: number;
  /** The effective slug — the stored one, or one derived from the name. Unique. */
  slug: string;
}

/** Poll titles no system claimed, grouped by their leading prefix — admin-only. */
export interface UnmatchedGame {
  prefix: string;
  count: number;
  exampleTitle: string;
}

export interface GameSystemListResponse {
  /** Most-played first. */
  systems: GameSystemWithCount[];
  /** Only present for an admin caller. */
  unmatched?: UnmatchedGame[];
}

export interface GameSystemDetail {
  system: GameSystemWithCount;
  /** Mean of each session's own average rating (unrated sessions excluded), or null. */
  averageScore: number | null;
  /** Who has run this system, most sessions first. GM names are public site-wide. */
  gameMasters: { displayName: string; count: number }[];
  /** Newest first. */
  games: TelegramGameSummary[];
}

/** A comment on a Telegram-sourced game session (see TelegramGameSummary). */
export interface GameComment {
  commentId: string;
  pollId: string;
  userId: string; // Telegram user id, as a string
  displayName: string;
  text: string;
  createdAt: string;
}

/**
 * A comment as the API serves it. A logged-out visitor gets a nickname for `displayName`
 * and no `userId` at all — the id would undo the anonymizing.
 */
export type PublicGameComment = Omit<GameComment, "userId"> & { userId?: string };

export interface SiteSettings {
  anonymizeLoggedOutView: boolean;
}

/** A presigned S3 PUT for an image (profile picture or game-system cover). */
export interface ImageUploadUrlResponse {
  uploadUrl: string;
  objectKey: string;
  expiresInSeconds: number;
}

export type AvatarUploadUrlResponse = ImageUploadUrlResponse;

/** One photo or video in the "About Us" gallery carousel. */
export interface MediaItem {
  mediaId: string;
  kind: "photo" | "video";
  url: string;
  /** Video only — a still frame shown before playback starts (the <video poster>). */
  posterUrl?: string;
  caption?: string;
  displayIndex: number;
  createdAt: string;
}

export interface MediaListResponse {
  /** Already sorted by displayIndex. */
  items: MediaItem[];
}

export interface TelegramRecentRating {
  pollId: string;
  questionText: string;
  rating: number;
  answeredAt: string;
}

export interface TelegramUserStats {
  telegramUserId: number;
  displayName: string;
  totalRatingsGiven: number;
  averageRatingGiven: number | null;
  recentRatings: TelegramRecentRating[];
  level: number;
  levelTitle: string;
  levelEmoji: string;
  currentXp: number;
  /** XP needed to reach the next level, or null if already at the max level. */
  xpForNextLevel: number | null;
  /** Sessions this person is the recorded GM of — the Mini App only shows "My feedback" when this is > 0. */
  gamesConducted: number;
}

/** One achievement, merged with the caller's own unlock status — see gamification.ts's ACHIEVEMENTS catalog. */
export interface TelegramAchievementStatus {
  id: string;
  title: string;
  description: string;
  emoji: string;
  category: AchievementCategory;
  tier: AchievementTier;
  threshold: number;
  unlocked: boolean;
  unlockedAt: string | null;
  /** The caller's current count toward `threshold` for this achievement's category. */
  progress: number;
}

/** One row in the "My Games Played" / "My Games Conducted" / "All Games" lists. */
export interface TelegramGameSummary {
  pollId: string;
  questionText: string;
  createdAt: string;
  gmDisplayName: string;
  /** The poll's creator as a `users` table id, when set — lets the admin "edit game"
   * UI preselect the current GM in a picker. Absent on polls with no recorded GM. */
  gmUserId?: string;
  playerCount: number;
  averageScore: number | null;
  /** The caller's own vote on this poll, or null if they didn't vote (or voted "see results"). */
  myRating: number | null;
}

export interface TelegramGameVoter {
  telegramUserId: number;
  displayName: string;
  rating: number;
  answeredAt: string;
}

/** The per-game drill-down: who voted what for a single session. */
export interface TelegramGameDetail extends TelegramGameSummary {
  voters: TelegramGameVoter[];
}

/** Same shape as TelegramGameVoter, but for the public (unauthenticated) game log — no reason to expose a raw Telegram user ID there. */
export interface PublicGameVoter {
  displayName: string;
  rating: number;
  answeredAt: string;
}

/** The public site's Game Log detail view — reuses TelegramGameSummary (myRating always null: an anonymous viewer has no rating of their own). */
export interface PublicGameDetail extends TelegramGameSummary {
  voters: PublicGameVoter[];
}

/** One month's session count, for the Game Log page's bar chart. `month` is "YYYY-MM". */
export interface GameLogMonthlyCount {
  month: string;
  count: number;
}

/** One row in a leaderboard list. */
export interface TelegramLeaderboardEntry {
  telegramUserId: number;
  displayName: string;
  gamesCount: number;
  /**
   * Standard competition ranking ("1224"): everyone on the same gamesCount shares a
   * place, and the next distinct score skips ahead by however many tied above it —
   * so two people tied for 1st are both 1st and the next is 3rd, never 2nd.
   */
  place: number;
}

/**
 * Both leaderboards, returned in full (not paginated) — at club scale these are tens
 * of rows, so the Mini App just shows the top 10 and expands the rest client-side
 * rather than making a second round trip.
 */
export interface TelegramLeaderboards {
  /** Most sessions played, by vote count. */
  players: TelegramLeaderboardEntry[];
  /** Most sessions run, by polls created. */
  gameMasters: TelegramLeaderboardEntry[];
}

export interface TelegramFeedbackSubmission {
  initData: string;
  pollId: string;
  adventureRating: number;
  tableRating: number;
  gmRating: number;
  selfRating: number;
  feedbackText?: string;
  revealIdentity: boolean;
}

export interface TelegramFeedbackEligibilityRequest {
  initData: string;
  pollId: string;
}

/**
 * Whether the caller may leave extended feedback on this poll: they must have a recorded
 * rating vote (`eligible`), and not have already submitted feedback for it (`alreadySubmitted`).
 */
export interface TelegramFeedbackEligibility {
  eligible: boolean;
  alreadySubmitted: boolean;
}

/** One feedback submission, as shown to the GM it's about. `submitterName` is null when
 * the player who left it chose not to reveal their identity. */
export interface TelegramFeedbackItem {
  feedbackId: string;
  submittedAt: string;
  submitterName: string | null;
  adventureRating: number;
  tableRating: number;
  gmRating: number;
  selfRating: number;
  feedbackText: string;
}

/** All feedback for one of the caller's sessions — only sessions with at least one
 * feedback item are included. */
export interface TelegramFeedbackForGame {
  pollId: string;
  gameTitle: string;
  gameCreatedAt: string;
  feedback: TelegramFeedbackItem[];
}

export interface LeaderboardEntry {
  /** Left out of a player entry shown to a logged-out visitor, who sees a nickname — the id would give the person away. */
  telegramUserId?: number;
  displayName: string;
  count: number;
}

export interface GameSpotlight {
  pollId: string;
  questionText: string;
  averageScore: number;
}

export interface RatingDistribution {
  /** counts[i] = number of individual votes with rating i+1, across every game in range */
  counts: number[];
  totalVotes: number;
}

/**
 * No system breakdown: Telegram polls carry a free-text questionText, not a
 * game-system id, so there's no source to build one from.
 */
export interface ClubStatistics {
  from: string | null;
  to: string | null;
  totalGames: number;
  /** Total seats filled across every session in range — one per rating cast. */
  totalSeats: number;
  /** Distinct people who sat at a table in range (unlike totalSeats, counts each once). */
  totalPlayers: number;
  /** Sessions per month across the selected range, oldest first. */
  gamesPerMonth: GameLogMonthlyCount[];
  /** Mean of each game's own average rating (games with no votes are excluded, not counted as 0) */
  averageScore: number | null;
  ratingDistribution: RatingDistribution;
  topGameMasters: LeaderboardEntry[];
  topPlayers: LeaderboardEntry[];
  highestRatedGame: GameSpotlight | null;
}

/** One game a person took part in, as the treasurer sees it. */
export interface MonthlyPlayerGame {
  pollId: string;
  title: string;
  /** When the game's rating poll was created (ISO) — the date the game counts under. */
  playedAt: string;
  /** Present (true) when the person ran the game as its game master rather than playing in it. */
  asMaster?: boolean;
}

/**
 * A person who took part in at least one game in the month — playing, or running it as the
 * game master — with the games to ask them to pay for. (Game masters chip in too.)
 */
export interface MonthlyPlayer {
  telegramUserId: number;
  name: string;
  /** Without the leading @. */
  username?: string;
  /** What the person wrote on their site profile, when they have one. */
  contact?: string;
  games: MonthlyPlayerGame[];
}

/** Who took part in the month's games: what the treasurer's list, and the end-of-month message, are made of. */
export interface MonthlyPlayersSummary {
  /** "YYYY-MM", Kyiv time. */
  month: string;
  /** Games that month with at least one player (a game nobody played in is left out, and so is its master). Includes the games only newcomers played. */
  gamesCount: number;
  /** Who is asked to pay: everyone who took part that month, except those for whom it was their very first game (it is free). */
  players: MonthlyPlayer[];
  /** Those who took part that month for the first time ever (one game, which is free), so they are not in `players`. */
  firstTimers: MonthlyPlayer[];
}

export interface MonthlyPlayersResponse extends MonthlyPlayersSummary {
  /** What each participant is asked to pay for the month, in hryvnias — the club's setting, also used by the end-of-month message. */
  monthlyFee: number;
}

export interface UpdateTreasurerSettingsRequest {
  monthlyFee: number;
}

/** Answer to "send me this month's list in Telegram". */
export interface SendTreasurerReportResponse {
  /** False when the bot may not write to this person: they have never opened it (pressed Start) or have blocked it. */
  delivered: boolean;
}
