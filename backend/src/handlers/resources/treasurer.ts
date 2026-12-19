import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { formatGameTitle } from "@ttrpg-club/shared";
import type {
  MonthlyPlayer,
  MonthlyPlayersResponse,
  MonthlyPlayersSummary,
  UpdateTreasurerSettingsRequest,
  User,
} from "@ttrpg-club/shared";
import { Tables, scanAll } from "../../lib/dynamo.js";
import { requireTreasurer } from "../../lib/auth.js";
import { parseJsonBody } from "../../lib/request.js";
import { HttpError, json } from "../../lib/response.js";
import { getMonthlyFee, isValidFee, setMonthlyFee, MAX_MONTHLY_FEE } from "../../lib/treasurerSettings.js";
import type { PollRecord, VoteRecord } from "./telegramGames.js";

// The club lives in Kyiv, and so does "which month was that game": a poll made at 00:30
// on the 1st belongs to the new month there, though it is still the old one in UTC.
// ("Europe/Kiev" is the name every ICU build knows; Kyiv is an alias of it.)
const KYIV_PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Kiev",
  year: "numeric",
  month: "2-digit",
});

/** "YYYY-MM" of an ISO timestamp, as the calendar in Kyiv shows it; null for garbage. */
export function kyivMonth(iso: string): string | null {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return null;
  const parts = KYIV_PARTS.formatToParts(new Date(time));
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  return year && month ? `${year}-${month}` : null;
}

interface Tally {
  telegramUserId: number;
  /** Newest record seen (a vote, or a poll the person ran), so the name and username shown are the person's current ones. */
  latestAt: string;
  firstName: string;
  lastName: string;
  username: string;
  /** The games in the month asked about, oldest first. */
  games: MonthlyPlayer["games"];
  /** Every game the person has taken part in up to the end of that month, this month's included. */
  gamesSoFar: number;
}

/** A person's first game in the club costs nothing; from the second one on they are asked to chip in. */
const FREE_GAMES = 1;

/** The parts of a name that both a vote and a poll's creator fields carry. */
interface Who {
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
}

/** "2026-09" → "2026-09"; anything else is the client's mistake. */
export function parseMonth(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw new HttpError(400, "month must look like 2026-09");
  }
  return value;
}

/**
 * Everyone who took part in a game in a month, and in which — for the person who asks them
 * to chip in. Two ways to take part: playing (voting on the game's rating poll, as the
 * statistics count it) and running the game as its master. Game masters pay like everyone
 * else, so they are in the list too; a master's own vote on their game is not a second
 * way of taking part in it.
 *
 * A game only counts when somebody played in it. A poll nobody voted on is most likely a
 * mistake or a test, so it brings neither a game to the count nor its master to the list.
 *
 * The first game a person takes part in is free, so a newcomer is left out of the month
 * they have played only that one game in. Whether a game is somebody's first is judged as
 * of the end of the month asked about, over all their games, as a player or as a master:
 * a first game in November and a second in December puts them in December's list only, and
 * a first and a second both in November put them in November's. The games that came before
 * decide who is a newcomer, and are not listed; the ones after the month change nothing.
 * The newcomers are not thrown away: they come back as `firstTimers`, so whoever asks can
 * see who was left out and why.
 *
 * Unlike the public statistics this is not anonymised: it is only for the treasurer and
 * admins (the page, and the message the bot sends them), and the names are the point.
 */
export async function computeMonthlyPlayers(month: string): Promise<MonthlyPlayersSummary> {
  // One read of every vote beats a query per game, now that the games before the month matter too, and it is
  // always fresh (the cached copy the public pages share is up to a minute old).
  const [allPolls, allVotes, users] = await Promise.all([
    scanAll<PollRecord>(Tables.telegramRatingPolls()),
    scanAll<VoteRecord>(Tables.telegramRatingVotes()),
    scanAll<User>(Tables.users()),
  ]);

  const votesByPoll = new Map<string, VoteRecord[]>();
  for (const vote of allVotes) {
    const forPoll = votesByPoll.get(vote.pollId);
    if (forPoll) forPoll.push(vote);
    else votesByPoll.set(vote.pollId, [vote]);
  }

  // The month's own games and every earlier one; a later game has no say in who was a newcomer back then.
  // "YYYY-MM" strings compare in calendar order.
  const polls = allPolls
    .flatMap((poll) => {
      const pollMonth = kyivMonth(poll.createdAt);
      return pollMonth !== null && pollMonth <= month ? [{ poll, inMonth: pollMonth === month }] : [];
    })
    .sort((a, b) => a.poll.createdAt.localeCompare(b.poll.createdAt));

  const byPerson = new Map<number, Tally>();
  /** Counts a game for a person; a game of the month asked about is also listed, and gives the person's name. */
  function addGame(
    telegramUserId: number,
    at: string,
    who: Who,
    game: MonthlyPlayer["games"][number],
    inMonth: boolean
  ) {
    const tally = byPerson.get(telegramUserId) ?? {
      telegramUserId,
      latestAt: at,
      firstName: "",
      lastName: "",
      username: "",
      games: [],
      gamesSoFar: 0,
    };
    byPerson.set(telegramUserId, tally);
    tally.gamesSoFar += 1;
    if (!inMonth) return;

    // The first record of the month sets the name; after that, a record at least as new as the last one replaces it
    // (people rename themselves, and the most recent record has the current name).
    if (tally.games.length === 0 || at >= tally.latestAt) {
      tally.latestAt = at;
      tally.firstName = who.firstName ?? "";
      tally.lastName = who.lastName ?? "";
      tally.username = who.username ?? "";
    }
    tally.games.push(game);
  }

  let gamesCount = 0;
  for (const { poll, inMonth } of polls) {
    const players = (votesByPoll.get(poll.pollId) ?? []).filter((vote) => vote.telegramUserId !== poll.creatorUserId);
    if (players.length === 0) continue;
    if (inMonth) gamesCount += 1;

    const game = { pollId: poll.pollId, title: formatGameTitle(poll.questionText), playedAt: poll.createdAt };
    for (const vote of players) addGame(vote.telegramUserId, vote.answeredAt, vote, game, inMonth);

    // Old polls have no creator at all: there is nobody to add for those.
    if (typeof poll.creatorUserId === "number") {
      addGame(
        poll.creatorUserId,
        poll.createdAt,
        { firstName: poll.creatorFirstName, lastName: poll.creatorLastName, username: poll.creatorUsername },
        { ...game, asMaster: true },
        inMonth
      );
    }
  }

  const contactById = new Map(users.map((u) => [u.userId, u.telegramOrViberContact?.trim()]));
  const toPlayers = (tallies: Tally[]): MonthlyPlayer[] =>
    tallies
      .map((tally) => {
        const username = tally.username?.replace(/^@/, "");
        const contact = contactById.get(String(tally.telegramUserId));
        return {
          telegramUserId: tally.telegramUserId,
          name: [tally.firstName, tally.lastName].filter(Boolean).join(" ") || username || String(tally.telegramUserId),
          ...(username && { username }),
          ...(contact && { contact }),
          games: tally.games,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, "uk"));

  // Somebody who played earlier but not this month is in neither list: there is nothing to say about them.
  const tookPart = Array.from(byPerson.values()).filter((tally) => tally.games.length > 0);
  return {
    month,
    gamesCount,
    players: toPlayers(tookPart.filter((tally) => tally.gamesSoFar > FREE_GAMES)),
    firstTimers: toPlayers(tookPart.filter((tally) => tally.gamesSoFar <= FREE_GAMES)),
  };
}

/** `GET /treasurer/players?month=YYYY-MM` — the month's participants, and the fee to ask of each. */
export async function listMonthlyPlayers(event: APIGatewayProxyEventV2) {
  await requireTreasurer(event);
  const month = parseMonth(event.queryStringParameters?.month);

  const [summary, monthlyFee] = await Promise.all([computeMonthlyPlayers(month), getMonthlyFee()]);
  const body: MonthlyPlayersResponse = { ...summary, monthlyFee };
  return json(200, body);
}

/** `PATCH /treasurer/settings` — what each participant is asked to pay for a month, from now on and in the end-of-month message. */
export async function updateTreasurerSettings(event: APIGatewayProxyEventV2) {
  await requireTreasurer(event);
  const { monthlyFee } = parseJsonBody(event) as Partial<UpdateTreasurerSettingsRequest>;
  if (!isValidFee(monthlyFee)) {
    throw new HttpError(400, `monthlyFee must be a positive number, at most ${MAX_MONTHLY_FEE}`);
  }
  // Kopiykas at most: 99.999 is a typo, not a price.
  const rounded = Math.round(monthlyFee * 100) / 100;
  if (rounded <= 0) throw new HttpError(400, "monthlyFee must be at least 0.01");
  await setMonthlyFee(rounded);
  return json(200, { monthlyFee: rounded });
}
