import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACHIEVEMENTS,
  CLUB_MEMBERS_ONLY_ERROR,
  LEVEL_THRESHOLDS,
  LEVEL_TITLES,
  type TelegramAchievementStatus,
  type TelegramGameSummary,
  type TelegramLeaderboardEntry,
} from "@ttrpg-club/shared";
import { poll, system, vote } from "./data";
import { ADMIN_ID, CLUB_CHAT_ID, call, signedInitData, useBackendFakes } from "./harness";

const { db, telegram } = useBackendFakes();

const ME = { id: 4242, first_name: "Олена", last_name: "Гравчиня" };
// Everyone who opens the Mini App is in the club chat, unless a test says otherwise.
beforeEach(() => telegram.addMember(ME.id));
const initData = () => signedInitData(ME);
const mini = (routeKey: string, body: Record<string, unknown> = {}, params?: Record<string, string>) =>
  call(routeKey, { params, body: { initData: initData(), ...body } });

describe("every Mini App endpoint", () => {
  const routes = [
    "POST /telegram/stats",
    "POST /telegram/feedback/mine",
    "POST /telegram/games/played",
    "POST /telegram/games/conducted",
    "POST /telegram/games/all",
    "POST /telegram/leaderboard",
    "POST /telegram/achievements",
  ];

  it.each(routes)("%s needs signed initData", async (route) => {
    expect((await call(route, { body: {} })).status).toBe(400);
    expect((await call(route, { body: { initData: "hash=00&auth_date=1" } })).status).toBe(401);
  });

  it("serves a correctly signed caller", async () => {
    for (const route of routes) expect((await mini(route)).status, route).toBe(200);
  });
});

describe("POST /telegram/stats", () => {
  it("starts a newcomer at level 1 with nothing rated", async () => {
    const { stats } = (await mini("POST /telegram/stats")).body;
    expect(stats).toMatchObject({
      telegramUserId: 4242,
      displayName: "Олена Гравчиня",
      totalRatingsGiven: 0,
      averageRatingGiven: null,
      recentRatings: [],
      level: 1,
      levelTitle: LEVEL_TITLES[0].title,
      currentXp: 0,
      xpForNextLevel: LEVEL_THRESHOLDS[0],
      gamesConducted: 0,
    });
  });

  it("totals the player's ratings and lists the ten most recent, newest first", async () => {
    const votes = Array.from({ length: 12 }, (_, i) =>
      vote(`p${i}`, 4242, (i % 10) + 1, { answeredAt: `2026-09-${String(i + 1).padStart(2, "0")}T12:00:00.000Z`, ...{ questionText: `Оцінка (D&D: ${i})` } })
    );
    db.seed("rating_votes", ...votes, vote("p0", 999, 10));

    const { stats } = (await mini("POST /telegram/stats")).body;

    expect(stats.totalRatingsGiven).toBe(12);
    expect(stats.averageRatingGiven).toBeCloseTo(votes.reduce((sum, v) => sum + v.rating, 0) / 12);
    expect(stats.recentRatings).toHaveLength(10);
    expect(stats.recentRatings.map((r: { pollId: string }) => r.pollId)).toEqual(["p11", "p10", "p9", "p8", "p7", "p6", "p5", "p4", "p3", "p2"]);
  });

  it("counts the games the player has run", async () => {
    db.seed("rating_polls", poll("a", { creatorUserId: 4242 }), poll("b", { creatorUserId: 4242 }), poll("c", { creatorUserId: 1 }));
    expect((await mini("POST /telegram/stats")).body.stats.gamesConducted).toBe(2);
  });

  it("reports the level and XP the poll bot has recorded", async () => {
    db.seed("player_level", { telegramUserId: 4242, level: 3, currentXp: 40 });
    const { stats } = (await mini("POST /telegram/stats")).body;
    expect(stats).toMatchObject({ level: 3, levelTitle: LEVEL_TITLES[2].title, levelEmoji: LEVEL_TITLES[2].emoji, currentXp: 40, xpForNextLevel: LEVEL_THRESHOLDS[2] });
  });
});

describe("feedback", () => {
  const FEEDBACK = { pollId: "p1", adventureRating: 8, tableRating: 9, gmRating: 10, selfRating: 7 };
  const submit = (over: Record<string, unknown> = {}) => mini("POST /telegram/feedback", { ...FEEDBACK, ...over });

  describe("POST /telegram/feedback/eligibility", () => {
    const eligibility = () => mini("POST /telegram/feedback/eligibility", { pollId: "p1" });

    it("needs a pollId", async () => {
      expect((await mini("POST /telegram/feedback/eligibility")).status).toBe(400);
    });

    it("is closed to someone who did not vote", async () => {
      expect((await eligibility()).body.eligibility).toEqual({ eligible: false, alreadySubmitted: false });
    });

    it("opens for a voter", async () => {
      db.seed("rating_votes", vote("p1", 4242, 8));
      expect((await eligibility()).body.eligibility).toEqual({ eligible: true, alreadySubmitted: false });
    });

    it("notes feedback already left — and not someone else's", async () => {
      db.seed("rating_votes", vote("p1", 4242, 8));
      db.seed("feedback", { pollId: "p1", feedbackId: "f1", telegramUserId: 777 });
      expect((await eligibility()).body.eligibility.alreadySubmitted).toBe(false);
      db.seed("feedback", { pollId: "p1", feedbackId: "f2", telegramUserId: 4242 });
      expect((await eligibility()).body.eligibility.alreadySubmitted).toBe(true);
    });
  });

  describe("POST /telegram/feedback", () => {
    it("stores the feedback of someone who voted", async () => {
      db.seed("rating_votes", vote("p1", 4242, 8));

      const res = await submit({ feedbackText: "  Було чудово  ", revealIdentity: true });

      expect(res.status).toBe(201);
      const [row] = db.rows<Record<string, unknown>>("feedback");
      expect(row).toMatchObject({
        pollId: "p1",
        telegramUserId: 4242,
        submitterFirstName: "Олена",
        submitterLastName: "Гравчиня",
        revealIdentity: true,
        adventureRating: 8,
        tableRating: 9,
        gmRating: 10,
        selfRating: 7,
        feedbackText: "Було чудово",
      });
      expect(row.feedbackId).toMatch(/^[0-9A-Z]{26}$/);
    });

    it("keeps the submitter anonymous unless they opt in", async () => {
      db.seed("rating_votes", vote("p1", 4242, 8));
      await submit();
      expect(db.rows<{ revealIdentity: boolean }>("feedback")[0].revealIdentity).toBe(false);
    });

    it("lets a voter leave feedback only once", async () => {
      db.seed("rating_votes", vote("p1", 4242, 8));
      expect((await submit()).status).toBe(201);
      expect((await submit()).status).toBe(409);
      expect(db.rows("feedback")).toHaveLength(1);
    });

    it("refuses someone who did not vote on the session", async () => {
      expect((await submit()).status).toBe(403);
      expect(db.rows("feedback")).toEqual([]);
    });

    it("needs a pollId", async () => {
      expect((await submit({ pollId: undefined })).status).toBe(400);
    });

    it.each([
      ["adventureRating", 0],
      ["tableRating", 11],
      ["gmRating", "8"],
      ["selfRating", null],
      ["adventureRating", undefined],
    ])("rejects %s = %j", async (field, value) => {
      db.seed("rating_votes", vote("p1", 4242, 8));
      const res = await submit({ [field]: value });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Ratings must be between 1 and 10");
      expect(db.rows("feedback")).toEqual([]);
    });

    it("accepts the ends of the scale", async () => {
      db.seed("rating_votes", vote("p1", 4242, 8));
      expect((await submit({ adventureRating: 1, tableRating: 10, gmRating: 1, selfRating: 10 })).status).toBe(201);
    });
  });

  describe("POST /telegram/feedback/mine — what a GM received", () => {
    function seedReceived() {
      db.seed(
        "rating_polls",
        poll("old", { creatorUserId: 4242, createdAt: "2026-07-01T10:00:00.000Z", questionText: "Оцінка (D&D: Шахти)" }),
        poll("new", { creatorUserId: 4242, createdAt: "2026-09-01T10:00:00.000Z", questionText: "Оцінка (D&D: Ліс)" }),
        poll("quiet", { creatorUserId: 4242, createdAt: "2026-08-01T10:00:00.000Z" }),
        poll("someone-elses", { creatorUserId: 1 })
      );
      const row = (pollId: string, feedbackId: string, over: Record<string, unknown> = {}) => ({
        pollId, feedbackId, telegramUserId: 500, submitterFirstName: "Іван", submitterLastName: "Таємний", submitterUsername: "",
        revealIdentity: false, adventureRating: 8, tableRating: 8, gmRating: 9, selfRating: 7, feedbackText: "ok",
        submittedAt: "2026-09-02T10:00:00.000Z", ...over,
      });
      db.seed(
        "feedback",
        row("old", "f1"),
        row("new", "f3", { submittedAt: "2026-09-03T10:00:00.000Z", revealIdentity: true, feedbackText: "пізніше" }),
        row("new", "f2", { submittedAt: "2026-09-02T10:00:00.000Z", feedbackText: "раніше" }),
        row("someone-elses", "f4")
      );
    }

    it("groups feedback by game, newest game first, and skips games with none", async () => {
      seedReceived();
      const { games } = (await mini("POST /telegram/feedback/mine")).body;
      expect(games.map((g: { pollId: string }) => g.pollId)).toEqual(["new", "old"]);
      expect(games[0]).toMatchObject({ gameTitle: "D&D: Ліс", gameCreatedAt: "2026-09-01T10:00:00.000Z" });
    });

    it("lists each game's feedback oldest first", async () => {
      seedReceived();
      const { games } = (await mini("POST /telegram/feedback/mine")).body;
      expect(games[0].feedback.map((f: { feedbackText: string }) => f.feedbackText)).toEqual(["раніше", "пізніше"]);
    });

    it("names a submitter only if they chose to be named", async () => {
      seedReceived();
      const { games } = (await mini("POST /telegram/feedback/mine")).body;
      const names = games[0].feedback.map((f: { submitterName: string | null }) => f.submitterName);
      expect(names).toEqual([null, "Іван Таємний"]);
      expect(JSON.stringify(games[1])).not.toContain("Таємний"); // the anonymous one stays out entirely
    });

    it("never shows another GM's feedback", async () => {
      seedReceived();
      expect(JSON.stringify((await mini("POST /telegram/feedback/mine")).body)).not.toContain("someone-elses");
    });
  });
});

describe("POST /telegram/achievements", () => {
  it("returns the whole catalogue, all locked for a newcomer", async () => {
    const { achievements } = (await mini("POST /telegram/achievements")).body as { achievements: TelegramAchievementStatus[] };
    expect(achievements).toHaveLength(ACHIEVEMENTS.length);
    expect(achievements.every((a) => !a.unlocked && a.unlockedAt === null)).toBe(true);
  });

  it("marks what the player has unlocked and shows progress toward the rest", async () => {
    db.seed("player_level", { telegramUserId: 4242, level: 2, gamesPlayed: 12, feedbackGiven: 3 });
    db.seed(
      "achievements",
      { telegramUserId: 4242, achievementId: "games_played_1", unlockedAt: "2026-08-01T10:00:00.000Z" },
      { telegramUserId: 4242, achievementId: "games_played_10", unlockedAt: "2026-09-01T10:00:00.000Z" },
      { telegramUserId: 999, achievementId: "feedback_given_1", unlockedAt: "2026-09-01T10:00:00.000Z" }
    );

    const { achievements } = (await mini("POST /telegram/achievements")).body as { achievements: TelegramAchievementStatus[] };
    const byId = Object.fromEntries(achievements.map((a) => [a.id, a]));

    expect(byId.games_played_1).toMatchObject({ unlocked: true, unlockedAt: "2026-08-01T10:00:00.000Z", progress: 12 });
    expect(byId.games_played_10.unlocked).toBe(true);
    expect(byId.games_played_50).toMatchObject({ unlocked: false, progress: 12, threshold: 50 });
    expect(byId.feedback_given_1.unlocked).toBe(false); // someone else's unlock
    expect(byId.feedback_given_10.progress).toBe(3);
    expect(byId.max_level.progress).toBe(2);
  });
});

describe("games lists", () => {
  /**
   *   g1  Jul  GM 111   — Олена played, rated 8
   *   g2  Aug  GM 4242  — Олена ran it (and rated her own game 10)
   *   g3  Sep  GM 111   — Олена did not play
   */
  function seedGames() {
    db.seed(
      "rating_polls",
      poll("g1", { createdAt: "2026-07-10T10:00:00.000Z", creatorUserId: 111 }),
      poll("g2", { createdAt: "2026-08-10T10:00:00.000Z", creatorUserId: 4242, creatorFirstName: "Олена", creatorLastName: "Гравчиня" }),
      poll("g3", { createdAt: "2026-09-10T10:00:00.000Z", creatorUserId: 111 })
    );
    db.seed(
      "rating_votes",
      vote("g1", 4242, 8), vote("g1", 501, 6),
      vote("g2", 4242, 10), vote("g2", 501, 7),
      vote("g3", 501, 9)
    );
  }
  const games = (res: { body: { games: TelegramGameSummary[] } }) => res.body.games.map((g) => g.pollId);

  it("played: only games the player rated — and not the ones they ran themselves", async () => {
    seedGames();
    const res = await mini("POST /telegram/games/played");
    expect(games(res)).toEqual(["g1"]);
    expect(res.body.games[0]).toMatchObject({ myRating: 8, playerCount: 2, averageScore: 7 });
  });

  it("conducted: only the games the player ran, with their own rating shown", async () => {
    seedGames();
    const res = await mini("POST /telegram/games/conducted");
    expect(games(res)).toEqual(["g2"]);
    expect(res.body.games[0]).toMatchObject({ myRating: 10, playerCount: 2 });
  });

  it("all: every game, newest first, each with the caller's own rating", async () => {
    seedGames();
    const res = await mini("POST /telegram/games/all");
    expect(games(res)).toEqual(["g3", "g2", "g1"]);
    expect(res.body.games.map((g: TelegramGameSummary) => g.myRating)).toEqual([null, 10, 8]);
  });

  it("filters every list by date, both ends inclusive", async () => {
    seedGames();
    expect(games(await mini("POST /telegram/games/all", { from: "2026-08-10", to: "2026-08-10" }))).toEqual(["g2"]);
    expect(games(await mini("POST /telegram/games/all", { from: "2026-08-11" }))).toEqual(["g3"]);
    expect(games(await mini("POST /telegram/games/played", { to: "2026-06-30" }))).toEqual([]);
  });

  it("skips a rated game whose poll is gone", async () => {
    db.seed("rating_votes", vote("ghost", 4242, 8));
    expect(games(await mini("POST /telegram/games/played"))).toEqual([]);
  });

  describe("POST /telegram/games/{pollId}/voters", () => {
    const voters = (pollId: string) => mini("POST /telegram/games/{pollId}/voters", {}, { pollId });

    it("lists who rated a game and how, best first", async () => {
      seedGames();
      const { game } = (await voters("g1")).body;
      expect(game.voters.map((v: { rating: number }) => v.rating)).toEqual([8, 6]);
      expect(game.voters[0]).toMatchObject({ telegramUserId: 4242, displayName: "Гравець4242 Тестовий" });
      expect(game.myRating).toBe(8);
    });

    it("404s an unknown game", async () => {
      expect((await voters("nope")).status).toBe(404);
    });
  });
});

describe("POST /telegram/leaderboard", () => {
  /**
   *   a  Aug 10  GM 111     b  Sep 05  GM 111     c  Sep 06  GM 222     d  Sep 07  no GM
   *   Players: 501 → a,b,c   502 → a,b   503 → b   504 → c   (GM 111 also votes on a)   plus a vote on a missing game
   */
  function seedBoard() {
    db.seed(
      "rating_polls",
      poll("a", { createdAt: "2026-08-10T10:00:00.000Z", creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }),
      poll("b", { createdAt: "2026-09-05T10:00:00.000Z", creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }),
      poll("c", { createdAt: "2026-09-06T10:00:00.000Z", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" }),
      { pollId: "d", createdAt: "2026-09-07T10:00:00.000Z", questionText: "Оцінка (Стара гра)" }
    );
    db.seed(
      "rating_votes",
      vote("a", 501, 8), vote("b", 501, 8), vote("c", 501, 8),
      vote("a", 502, 8), vote("b", 502, 8),
      vote("b", 503, 8),
      vote("c", 504, 8),
      vote("a", 111, 9),
      vote("zz", 501, 8)
    );
  }
  const board = async (body: Record<string, unknown> = {}) => (await mini("POST /telegram/leaderboard", body)).body.leaderboards;
  const places = (entries: TelegramLeaderboardEntry[]) => entries.map((e) => [e.telegramUserId, e.gamesCount, e.place]);

  it("ranks players by games played, sharing a place on ties", async () => {
    seedBoard();
    expect(places((await board()).players)).toEqual([
      [501, 3, 1],
      [502, 2, 2],
      [503, 1, 3],
      [504, 1, 3],
    ]);
  });

  it("ranks game masters by games run, skipping games with no recorded GM", async () => {
    seedBoard();
    expect(places((await board()).gameMasters)).toEqual([
      [111, 2, 1],
      [222, 1, 2],
    ]);
  });

  it("does not count a GM's vote on their own game as playing — and ignores votes on missing games", async () => {
    seedBoard();
    const { players } = await board();
    expect(players.map((p: TelegramLeaderboardEntry) => p.telegramUserId)).not.toContain(111);
    expect(players.find((p: TelegramLeaderboardEntry) => p.telegramUserId === 501).gamesCount).toBe(3); // not 4
  });

  it("filters by the date of the game, not of the vote", async () => {
    seedBoard();
    const september = await board({ from: "2026-09-01", to: "2026-09-30" });
    expect(places(september.players)).toEqual([
      [501, 2, 1],
      [502, 1, 2],
      [503, 1, 2],
      [504, 1, 2],
    ]);
    expect(places(september.gameMasters)).toEqual([
      [111, 1, 1],
      [222, 1, 1],
    ]);
  });

  it("is empty for an empty club", async () => {
    expect(await board()).toEqual({ players: [], gameMasters: [] });
  });
});

describe("POST /telegram/polls — start a rating poll from the Mini App", () => {
  const DND = "d1feef98-99be-492e-b522-cda9665fde93";
  const create = (body: Record<string, unknown> = {}) => mini("POST /telegram/polls", { systemId: DND, sessionName: "Шахти #1", ...body });

  function ready() {
    db.seed("game_systems", system(DND, "D&D"));
    telegram.addMember(ME.id);
  }

  it("posts the poll to the club chat and records it as the player's game", async () => {
    ready();

    const res = await create();

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ pollId: "tg-poll-1", questionText: "Оцінка (D&D: Шахти #1)" });

    const [sent] = telegram.callsTo("sendPoll");
    expect(sent.payload).toMatchObject({ chat_id: CLUB_CHAT_ID, question: "Оцінка (D&D: Шахти #1)", is_anonymous: false, allows_multiple_answers: false });
    expect(sent.payload.options).toHaveLength(11); // "see results" + 1…10
    expect(sent.payload.options).toEqual(expect.arrayContaining(["Подивитись відповідь", "10 / 10 🌟🌟🌟"]));

    expect(db.rows("rating_polls")).toEqual([
      expect.objectContaining({
        pollId: "tg-poll-1",
        questionText: "Оцінка (D&D: Шахти #1)",
        chatId: CLUB_CHAT_ID,
        creatorUserId: 4242,
        creatorFirstName: "Олена",
        creatorLastName: "Гравчиня",
      }),
    ]);
  });

  it("makes a game that shows up in the Game Log and counts toward the system", async () => {
    ready();
    await create();
    expect((await call("GET /game-log")).body.games.map((g: TelegramGameSummary) => g.pollId)).toEqual(["tg-poll-1"]);
    expect((await call("GET /game-systems/{systemId}", { params: { systemId: DND } })).body.system.sessionCount).toBe(1);
  });

  it("follows up with the feedback button, deep-linking to this poll", async () => {
    ready();
    await create();
    const [message] = telegram.callsTo("sendMessage");
    expect(message.payload).toMatchObject({ chat_id: CLUB_CHAT_ID });
    expect(JSON.stringify(message.payload.reply_markup)).toContain("https://t.me/testbot/app?startapp=feedback_tg-poll-1");
  });

  it("posts into the club's topic when one is configured", async () => {
    ready();
    vi.stubEnv("TELEGRAM_CLUB_CHAT_THREAD_ID", "77");
    await create();
    expect(telegram.callsTo("sendPoll")[0].payload.message_thread_id).toBe(77);
    expect(telegram.callsTo("sendMessage")[0].payload.message_thread_id).toBe(77);
    expect(db.rows("rating_polls")[0]).toMatchObject({ messageThreadId: 77 });
  });

  it("still succeeds when only the feedback-link message fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    ready();
    telegram.failNext("sendMessage", "Bad Request: message thread not found");
    expect((await create()).status).toBe(201);
    expect(db.rows("rating_polls")).toHaveLength(1);
  });

  it("only lets members of the club chat start a poll", async () => {
    db.seed("game_systems", system(DND, "D&D"));
    telegram.members.delete(ME.id);
    const res = await create();
    expect(res.status).toBe(403);
    expect(telegram.callsTo("sendPoll")).toEqual([]);
    expect(db.rows("rating_polls")).toEqual([]);
  });

  it("answers 502 with Telegram's reason, and stores nothing, if the poll cannot be posted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    ready();
    telegram.failNext("sendPoll", "Bad Request: not enough rights to send polls to the chat");
    const res = await create();
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("not enough rights to send polls");
    expect(db.rows("rating_polls")).toEqual([]);
  });

  it("validates the request before bothering Telegram", async () => {
    ready();
    expect((await create({ sessionName: "   " })).status).toBe(400);
    expect((await create({ sessionName: "я".repeat(151) })).status).toBe(400);
    expect((await create({ systemId: undefined })).status).toBe(400);
    expect((await create({ systemId: "nope" })).status).toBe(404);
    expect(telegram.calls).toEqual([]);
  });

  it("accepts a session name of exactly 150 characters", async () => {
    ready();
    expect((await create({ sessionName: "я".repeat(150) })).status).toBe(201);
  });

  it("answers a Mini App with no valid initData with 401", async () => {
    ready();
    expect((await call("POST /telegram/polls", { body: { initData: "x=1&hash=00", systemId: DND, sessionName: "Шахти" } })).status).toBe(401);
  });
});

describe("the Mini App is for the club's members", () => {
  const OUTSIDER = { id: 7777, first_name: "Стороння", last_name: "Людина" };
  const ADMIN = { id: ADMIN_ID, first_name: "Адмін" };
  const MINUTE = 60 * 1000;
  const FEEDBACK = { pollId: "p1", adventureRating: 8, tableRating: 9, gmRating: 10, selfRating: 7 };

  /** Every endpoint behind initData, with a request that would succeed for a member who voted on p1. */
  const endpoints: [string, Record<string, unknown>, Record<string, string> | undefined][] = [
    ["POST /telegram/stats", {}, undefined],
    ["POST /telegram/feedback/eligibility", { pollId: "p1" }, undefined],
    ["POST /telegram/feedback", FEEDBACK, undefined],
    ["POST /telegram/feedback/mine", {}, undefined],
    ["POST /telegram/achievements", {}, undefined],
    ["POST /telegram/games/played", {}, undefined],
    ["POST /telegram/games/conducted", {}, undefined],
    ["POST /telegram/games/all", {}, undefined],
    ["POST /telegram/games/{pollId}/voters", {}, { pollId: "p1" }],
    ["POST /telegram/leaderboard", {}, undefined],
  ];

  /** A game that ME and the outsider both voted on, so refusing is the only thing standing between the outsider and data. */
  function seedGame() {
    db.seed("rating_polls", poll("p1", { createdAt: "2026-07-10T10:00:00.000Z", creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }));
    db.seed("rating_votes", vote("p1", ME.id, 9), vote("p1", OUTSIDER.id, 8), vote("p1", 501, 7));
  }
  const ask = (user: { id: number; first_name: string; last_name?: string }, route: string, body: Record<string, unknown>, params?: Record<string, string>) =>
    call(route, { params, body: { initData: signedInitData(user), ...body } });

  /** Sets the clock; only Date is faked, so nothing else waits on a timer. */
  function clock(start = "2026-12-01T12:00:00Z") {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(start));
    return (afterMs: number) => vi.setSystemTime(new Date(new Date(start).getTime() + afterMs));
  }

  it.each(endpoints)("%s answers a member (so the refusals below are about the chat, nothing else)", async (route, body, params) => {
    seedGame();
    const res = await ask(ME, route, body, params);
    expect(res.status).toBe(route === "POST /telegram/feedback" ? 201 : 200);
  });

  it.each(endpoints)("%s refuses someone who is not in the club chat", async (route, body, params) => {
    seedGame();
    const res = await ask(OUTSIDER, route, body, params);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: CLUB_MEMBERS_ONLY_ERROR }); // no games, no names, no ratings
  });

  it("stores nothing for them, even where they did vote", async () => {
    seedGame();
    await ask(OUTSIDER, "POST /telegram/feedback", FEEDBACK);
    expect(db.rows("feedback")).toEqual([]);
  });

  it("shows them nothing of the club's games, voters or standings", async () => {
    seedGame();
    const bodies = await Promise.all(
      endpoints.map(([route, body, params]) => ask(OUTSIDER, route, body, params).then((res) => JSON.stringify(res.body)))
    );
    for (const text of bodies) {
      expect(text).not.toContain("Майстер");
      expect(text).not.toContain("p1");
      expect(text).not.toContain("501");
    }
  });

  it.each(["left", "kicked"])("treats someone who is '%s' as outside", async (status) => {
    telegram.addMember(OUTSIDER.id, status);
    expect((await ask(OUTSIDER, "POST /telegram/games/all", {})).status).toBe(403);
  });

  it.each(["member", "administrator", "creator", "restricted"])("lets in a member who is '%s'", async (status) => {
    telegram.addMember(OUTSIDER.id, status);
    expect((await ask(OUTSIDER, "POST /telegram/games/all", {})).status).toBe(200);
  });

  it("lets an admin in whether or not they are in the chat, without asking Telegram", async () => {
    seedGame();
    expect((await ask(ADMIN, "POST /telegram/games/all", {})).status).toBe(200);
    expect(telegram.callsTo("getChatMember")).toEqual([]);
  });

  it("does not bother Telegram about a caller whose initData is missing or forged", async () => {
    expect((await call("POST /telegram/games/all", { body: {} })).status).toBe(400);
    expect((await call("POST /telegram/games/all", { body: { initData: "hash=00&auth_date=1" } })).status).toBe(401);
    expect((await call("POST /telegram/games/all", { body: { initData: 42 } })).status).toBe(400);
    expect(telegram.calls).toEqual([]);
  });

  describe("how often Telegram is asked", () => {
    it("once per member per ten minutes, whichever screens they open", async () => {
      const at = clock();
      for (const [offset, route] of [[0, "POST /telegram/stats"], [1, "POST /telegram/games/all"], [5, "POST /telegram/leaderboard"], [9, "POST /telegram/achievements"]] as const) {
        at(offset * MINUTE);
        expect((await mini(route)).status).toBe(200);
      }
      expect(telegram.callsTo("getChatMember")).toEqual([
        { method: "getChatMember", payload: { chat_id: CLUB_CHAT_ID, user_id: ME.id } },
      ]);
    });

    it("notices after ten minutes that they left", async () => {
      const at = clock();
      expect((await mini("POST /telegram/games/all")).status).toBe(200);

      telegram.members.delete(ME.id);
      at(5 * MINUTE);
      expect((await mini("POST /telegram/games/all")).status).toBe(200); // still the remembered answer
      at(10 * MINUTE + 1);
      const res = await mini("POST /telegram/games/all");
      expect(res.status).toBe(403);
      expect(res.body.error).toBe(CLUB_MEMBERS_ONLY_ERROR);
    });

    it("lets them back in once they have rejoined and the remembered 'no' has expired", async () => {
      const at = clock();
      telegram.members.delete(ME.id);
      expect((await mini("POST /telegram/games/all")).status).toBe(403);

      telegram.addMember(ME.id);
      at(10 * MINUTE + 1);
      expect((await mini("POST /telegram/games/all")).status).toBe(200);
    });

    it("remembers each person separately", async () => {
      seedGame();
      expect((await mini("POST /telegram/games/all")).status).toBe(200);
      expect((await ask(OUTSIDER, "POST /telegram/games/all", {})).status).toBe(403);
      expect((await mini("POST /telegram/games/all")).status).toBe(200);
    });
  });

  describe("when Telegram cannot be asked", () => {
    it("keeps the Mini App open rather than locking everybody out, and says so in the log", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      telegram.chatMissing = true; // every Bot API call fails: a configuration fault or an outage

      expect((await mini("POST /telegram/games/all")).status).toBe(200);
      expect(log).toHaveBeenCalled();
    });

    it("but starting a poll, which posts into the chat, still asks every time and refuses", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      db.seed("game_systems", system("d1feef98-99be-492e-b522-cda9665fde93", "D&D"));
      telegram.chatMissing = true;

      const res = await mini("POST /telegram/polls", { systemId: "d1feef98-99be-492e-b522-cda9665fde93", sessionName: "Шахти #1" });

      expect(res.status).toBe(502);
      expect(db.rows("rating_polls")).toEqual([]);
    });
  });
});

describe("Mini App input limits and types", () => {
  const FEEDBACK = { pollId: "p1", adventureRating: 8, tableRating: 9, gmRating: 10, selfRating: 7 };
  const submit = (over: Record<string, unknown> = {}) => mini("POST /telegram/feedback", { ...FEEDBACK, ...over });

  it("feedback text: 2000 characters are fine, 2001 are not (the GM receives it as one Telegram message)", async () => {
    db.seed("rating_votes", vote("p1", 4242, 8));
    expect((await submit({ feedbackText: "я".repeat(2001) })).status).toBe(400);
    expect(db.rows("feedback")).toEqual([]);
    expect((await submit({ feedbackText: "я".repeat(2000) })).status).toBe(201);
  });

  it("feedback text and poll id must be text, not something that would blow up in the database", async () => {
    db.seed("rating_votes", vote("p1", 4242, 8));
    for (const wrong of [123, true, ["a"], { a: 1 }]) {
      expect((await submit({ feedbackText: wrong })).status, `feedbackText=${JSON.stringify(wrong)}`).toBe(400);
      expect((await submit({ pollId: wrong })).status, `pollId=${JSON.stringify(wrong)}`).toBe(400);
      expect((await mini("POST /telegram/feedback/eligibility", { pollId: wrong })).status).toBe(400);
    }
  });

  it("session name and system id must be text too", async () => {
    db.seed("game_systems", system("d1feef98-99be-492e-b522-cda9665fde93", "D&D"));
    telegram.addMember(ME.id);
    for (const wrong of [123, true, ["a"], { a: 1 }]) {
      expect((await mini("POST /telegram/polls", { systemId: "d1feef98-99be-492e-b522-cda9665fde93", sessionName: wrong })).status).toBe(400);
      expect((await mini("POST /telegram/polls", { systemId: wrong, sessionName: "Шахти" })).status).toBe(400);
    }
    expect(telegram.callsTo("sendPoll")).toEqual([]);
  });
});
