import type {
  ClubStatistics,
  GameLogMonthlyCount,
  GameSystemWithCount,
  PublicGameMaster,
  TelegramGameSummary,
} from "@ttrpg-club/shared";

/** The club's API answers, as the home page and system pages consume them. */

export function system(over: Partial<GameSystemWithCount> = {}): GameSystemWithCount {
  return {
    systemId: "d1feef98-99be-492e-b522-cda9665fde93",
    slug: "dnd",
    name: "D&D",
    description: "Героїчна гра",
    displayIndex: 0,
    aliases: [],
    sessionCount: 48,
    ...over,
  };
}

export const SYSTEMS: GameSystemWithCount[] = [
  system(),
  system({ systemId: "9921b7c6", slug: "dragonbane", name: "Dragonbane", sessionCount: 38 }),
  system({ systemId: "5fcca94e", slug: "klynky-v-pitmi", name: "Клинки в пітьмі", sessionCount: 4 }),
];

export function gameMaster(over: Partial<PublicGameMaster> = {}): PublicGameMaster {
  return { userId: "111", firstName: "Марія", lastName: "Майстер", bio: "Веду Delta Green", profilePictureUrl: null, ...over };
}

export function game(over: Partial<TelegramGameSummary> = {}): TelegramGameSummary {
  return {
    pollId: "p1",
    questionText: "Оцінка (D&D: Шахти)",
    createdAt: "2026-09-10T10:00:00.000Z",
    gmDisplayName: "Марія Майстер",
    gmUserId: "111",
    playerCount: 4,
    averageScore: 8.5,
    myRating: null,
    ...over,
  };
}

export const MONTHS: GameLogMonthlyCount[] = [
  { month: "2026-07", count: 100 },
  { month: "2026-08", count: 90 },
  { month: "2026-09", count: 47 },
];

export const STATISTICS: ClubStatistics = {
  from: null,
  to: null,
  totalGames: 237,
  totalSeats: 1105,
  totalPlayers: 60,
  gamesPerMonth: MONTHS,
  averageScore: 8.9,
  ratingDistribution: { counts: [0, 0, 0, 0, 1, 2, 5, 10, 20, 30], totalVotes: 68 },
  topGameMasters: [],
  topPlayers: [],
  highestRatedGame: null,
};

/** Every endpoint the home page calls, answered with a small but realistic club. */
export function homeApi() {
  return {
    "GET /game-systems": { systems: SYSTEMS },
    "GET /game-masters": { gameMasters: [gameMaster(), gameMaster({ userId: "222", firstName: "Петро", lastName: "Ведучий" })] },
    "GET /statistics": { statistics: STATISTICS },
    "GET /game-log": { games: [game(), game({ pollId: "p2", questionText: "Оцінка (Delta Green: Справа)" })], hasMore: true, gamesPerMonth: MONTHS },
  };
}
