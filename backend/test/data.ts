import type { GameComment, GameSystem, SignupRequest, User } from "@ttrpg-club/shared";
import type { PollRecord, VoteRecord } from "../src/handlers/resources/telegramGames";

/** Builders for rows in the club's tables, with sensible defaults. */

export function user(userId: number, over: Partial<User> = {}): User {
  return {
    userId: String(userId),
    firstName: `Ім'я${userId}`,
    lastName: `Прізвище${userId}`,
    telegramOrViberContact: "",
    roles: ["player"],
    createdAt: "2026-01-01T00:00:00.000Z",
    ...over,
  } as User;
}

export function gm(userId: number, over: Partial<User> = {}): User {
  return user(userId, { roles: ["player", "dm"], bio: `Біо майстра ${userId}`, ...over });
}

export function poll(pollId: string, over: Partial<PollRecord> = {}): PollRecord {
  return {
    pollId,
    questionText: `Оцінка (D&D: ${pollId})`,
    createdAt: "2026-09-01T10:00:00.000Z",
    creatorUserId: 111,
    creatorFirstName: "Марія",
    creatorLastName: "Майстер",
    ...over,
  };
}

/**
 * A game in January 2026 with the given people as its players and nobody as its master. A newcomer's first game is
 * free, so a test about who is asked to chip in first gives its cast a game behind them: these are the rows to seed.
 */
export function earlierGame(pollId: string, playerIds: number[]): { poll: PollRecord; votes: VoteRecord[] } {
  return {
    poll: { pollId, questionText: "Оцінка (Давня гра)", createdAt: "2026-01-10T10:00:00.000Z" },
    votes: playerIds.map((id) => vote(pollId, id, 8, { answeredAt: "2026-01-10T12:00:00.000Z" })),
  };
}

export function vote(pollId: string, telegramUserId: number, rating: number, over: Partial<VoteRecord> = {}): VoteRecord {
  return {
    pollId,
    telegramUserId,
    rating,
    firstName: `Гравець${telegramUserId}`,
    lastName: "Тестовий",
    username: "",
    answeredAt: "2026-09-01T12:00:00.000Z",
    ...over,
  };
}

export function system(systemId: string, name: string, over: Partial<GameSystem> = {}): GameSystem {
  return { systemId, name, description: "", displayIndex: 0, aliases: [], ...over };
}

export function comment(pollId: string, commentId: string, over: Partial<GameComment> = {}): GameComment {
  return {
    commentId,
    pollId,
    userId: "222",
    displayName: "Олена Коментатор",
    text: "Чудова гра!",
    createdAt: "2026-09-02T09:00:00.000Z",
    ...over,
  };
}

export function signup(requestId: string, over: Partial<SignupRequest> = {}): SignupRequest {
  return {
    requestId,
    firstName: "Новачок",
    telegramOrViberContact: "@novachok",
    status: "PENDING",
    createdAt: "2026-09-03T10:00:00.000Z",
    ...over,
  };
}
