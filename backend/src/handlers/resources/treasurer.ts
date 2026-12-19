import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { formatGameTitle } from "@ttrpg-club/shared";
import type { MonthlyPlayer, MonthlyPlayersResponse, User } from "@ttrpg-club/shared";
import { Tables, scanAll } from "../../lib/dynamo.js";
import { requireTreasurer } from "../../lib/auth.js";
import { HttpError, json } from "../../lib/response.js";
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
  /** Newest vote seen, so the name and username shown are the person's current ones. */
  latestAt: string;
  firstName: string;
  lastName: string;
  username: string;
  games: MonthlyPlayer["games"];
}

/**
 * Everyone who played in a month, and in which games — for the person who asks them to
 * chip in. Played means voted on the game's rating poll (as the statistics count it); the
 * game master's own vote on their game is not playing it.
 *
 * Unlike the public statistics this is not anonymised: it is only for the treasurer and
 * admins, and the names are the point.
 */
export async function listMonthlyPlayers(event: APIGatewayProxyEventV2) {
  await requireTreasurer(event);

  const month = event.queryStringParameters?.month;
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new HttpError(400, "month must look like 2026-09");
  }

  const allPolls = await scanAll<PollRecord>(Tables.telegramRatingPolls());
  const polls = allPolls
    .filter((poll) => kyivMonth(poll.createdAt) === month)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const [votesPerPoll, users] = await Promise.all([
    Promise.all(polls.map((poll) => fetchVotesForPoll(poll.pollId))),
    scanAll<User>(Tables.users()),
  ]);

  const byPlayer = new Map<number, Tally>();
  let gamesCount = 0;
  polls.forEach((poll, index) => {
    const players = votesPerPoll[index].filter((vote: VoteRecord) => vote.telegramUserId !== poll.creatorUserId);
    if (players.length === 0) return;
    gamesCount += 1;

    for (const vote of players) {
      const tally = byPlayer.get(vote.telegramUserId) ?? {
        telegramUserId: vote.telegramUserId,
        latestAt: vote.answeredAt,
        firstName: vote.firstName,
        lastName: vote.lastName,
        username: vote.username,
        games: [],
      };
      // People rename themselves: the most recent vote has the current name.
      if (vote.answeredAt >= tally.latestAt) {
        tally.latestAt = vote.answeredAt;
        tally.firstName = vote.firstName;
        tally.lastName = vote.lastName;
        tally.username = vote.username;
      }
      tally.games.push({ pollId: poll.pollId, title: formatGameTitle(poll.questionText), playedAt: poll.createdAt });
      byPlayer.set(vote.telegramUserId, tally);
    }
  });

  const contactById = new Map(users.map((u) => [u.userId, u.telegramOrViberContact?.trim()]));
  const players: MonthlyPlayer[] = Array.from(byPlayer.values())
    .map((tally) => {
      const username = tally.username?.replace(/^@/, "");
      const contact = contactById.get(String(tally.telegramUserId));
      return {
        telegramUserId: tally.telegramUserId,
        name: [tally.firstName, tally.lastName].filter(Boolean).join(" "),
        ...(username && { username }),
        ...(contact && { contact }),
        games: tally.games,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "uk"));

  const body: MonthlyPlayersResponse = { month, gamesCount, players };
  return json(200, body);
}
