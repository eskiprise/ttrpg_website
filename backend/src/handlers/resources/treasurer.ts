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
import { fetchVotesForPoll, type PollRecord, type VoteRecord } from "./telegramGames.js";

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
  games: MonthlyPlayer["games"];
}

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
 * Unlike the public statistics this is not anonymised: it is only for the treasurer and
 * admins (the page, and the message the bot sends them), and the names are the point.
 */
export async function computeMonthlyPlayers(month: string): Promise<MonthlyPlayersSummary> {
  const allPolls = await scanAll<PollRecord>(Tables.telegramRatingPolls());
  const polls = allPolls
    .filter((poll) => kyivMonth(poll.createdAt) === month)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const [votesPerPoll, users] = await Promise.all([
    Promise.all(polls.map((poll) => fetchVotesForPoll(poll.pollId))),
    scanAll<User>(Tables.users()),
  ]);

  const byPerson = new Map<number, Tally>();
  /** Adds a game to a person, taking their name from the newest record there is of them. */
  function addGame(telegramUserId: number, at: string, who: Who, game: MonthlyPlayer["games"][number]) {
    const known = byPerson.get(telegramUserId);
    const tally = known ?? { telegramUserId, latestAt: at, firstName: "", lastName: "", username: "", games: [] };
    // The first record of a person sets the name; after that, a record at least as new as the last one replaces it
    // (people rename themselves, and the most recent record has the current name).
    if (!known || at >= tally.latestAt) {
      tally.latestAt = at;
      tally.firstName = who.firstName ?? "";
      tally.lastName = who.lastName ?? "";
      tally.username = who.username ?? "";
    }
    tally.games.push(game);
    byPerson.set(telegramUserId, tally);
  }

  let gamesCount = 0;
  polls.forEach((poll, index) => {
    const players = votesPerPoll[index].filter((vote: VoteRecord) => vote.telegramUserId !== poll.creatorUserId);
    if (players.length === 0) return;
    gamesCount += 1;

    const game = { pollId: poll.pollId, title: formatGameTitle(poll.questionText), playedAt: poll.createdAt };
    for (const vote of players) addGame(vote.telegramUserId, vote.answeredAt, vote, game);

    // Old polls have no creator at all: there is nobody to add for those.
    if (typeof poll.creatorUserId === "number") {
      addGame(
        poll.creatorUserId,
        poll.createdAt,
        { firstName: poll.creatorFirstName, lastName: poll.creatorLastName, username: poll.creatorUsername },
        { ...game, asMaster: true }
      );
    }
  });

  const contactById = new Map(users.map((u) => [u.userId, u.telegramOrViberContact?.trim()]));
  const players: MonthlyPlayer[] = Array.from(byPerson.values())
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

  return { month, gamesCount, players };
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
