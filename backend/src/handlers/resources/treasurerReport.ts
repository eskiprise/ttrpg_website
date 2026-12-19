import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { formatPaymentList, shiftMonth } from "@ttrpg-club/shared";
import type { SendTreasurerReportResponse, User } from "@ttrpg-club/shared";
import { Tables, scanAll } from "../../lib/dynamo.js";
import { requireTreasurer } from "../../lib/auth.js";
import { parseJsonBody } from "../../lib/request.js";
import { json } from "../../lib/response.js";
import { sendDirectMessage } from "../../lib/telegramBot.js";
import { getLastReportMonth, getMonthlyFee, markReportSent } from "../../lib/treasurerSettings.js";
import { computeMonthlyPlayers, kyivMonth, parseMonth } from "./treasurer.js";

/**
 * The month's list, sent to the treasurers in a private message from the bot — the same
 * list, in the same words, as the "copy" button on /treasurer (both come from
 * formatPaymentList). Sent by a schedule on the 1st, and on demand to whoever asks for it.
 */

/** Telegram refuses a text over 4096 characters; stay well under it. */
const MESSAGE_LIMIT = 3500;

/** The text in pieces a Telegram message can hold, cut between lines — a person's line is never split. */
export function splitIntoMessages(text: string, limit = MESSAGE_LIMIT): string[] {
  const messages: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    const joined = current ? `${current}\n${line}` : line;
    if (joined.length > limit && current) {
      messages.push(current);
      current = line;
    } else {
      current = joined;
    }
  }
  if (current) messages.push(current);
  return messages;
}

/** The month that has just ended, by the calendar in Kyiv — where the club lives, and where its months are counted. */
export function previousKyivMonth(now: Date): string {
  const current = kyivMonth(now.toISOString());
  if (!current) throw new Error("Could not read the current month");
  return shiftMonth(current, -1);
}

async function reportMessages(month: string): Promise<string[]> {
  const [summary, fee] = await Promise.all([computeMonthlyPlayers(month), getMonthlyFee()]);
  return splitIntoMessages(formatPaymentList(summary, fee));
}

/** Sends every piece to one person; "not-started" when Telegram won't let the bot write to them. */
async function deliver(userId: number, messages: string[]): Promise<"sent" | "not-started"> {
  for (const message of messages) {
    if (!(await sendDirectMessage(userId, message))) return "not-started";
  }
  return "sent";
}

/** Everyone who has been given the treasurer role. */
async function treasurerIds(): Promise<number[]> {
  const users = await scanAll<User>(Tables.users());
  return users
    .filter((user) => user.roles?.includes("treasurer"))
    .map((user) => Number(user.userId))
    .filter((id) => Number.isSafeInteger(id));
}

export interface ReportOutcome {
  month: string;
  status: "sent" | "already-sent" | "no-recipients";
  /** Treasurers who got the list. */
  delivered: number;
  /** Treasurers the bot may not write to: they have never opened it, or have blocked it. */
  notStarted: number[];
  /** Treasurers lost to a Telegram outage. */
  failed: number;
}

/**
 * The scheduled run: the list for `month` (default: the month that has just ended) to every
 * treasurer. Safe to trigger twice — a month already sent is skipped, unless `force` says
 * to send it again (a manual re-run).
 *
 * A treasurer who never pressed Start in the bot can't be written to; that is logged and
 * the others still get theirs. If Telegram itself is down for everyone, this throws so the
 * schedule's own retry runs it again — rather than losing the month.
 */
export async function runMonthlyReport(
  options: { month?: string; force?: boolean; now?: Date } = {}
): Promise<ReportOutcome> {
  const month = options.month ?? previousKyivMonth(options.now ?? new Date());
  const outcome: ReportOutcome = { month, status: "sent", delivered: 0, notStarted: [], failed: 0 };

  if (!options.force && (await getLastReportMonth()) === month) {
    console.log(`Treasurer report for ${month} was already sent; skipping`);
    return { ...outcome, status: "already-sent" };
  }

  const recipients = await treasurerIds();
  if (recipients.length === 0) {
    console.warn(`Treasurer report for ${month}: nobody has the treasurer role, so nobody to send it to`);
    return { ...outcome, status: "no-recipients" };
  }

  const messages = await reportMessages(month);
  for (const userId of recipients) {
    try {
      if ((await deliver(userId, messages)) === "sent") outcome.delivered += 1;
      else outcome.notStarted.push(userId);
    } catch {
      outcome.failed += 1; // already logged where it happened
    }
  }

  console.log(
    `Treasurer report for ${month}: delivered to ${outcome.delivered} of ${recipients.length}` +
      (outcome.notStarted.length ? `; the bot may not write to ${outcome.notStarted.join(", ")} (never pressed Start?)` : "") +
      (outcome.failed ? `; ${outcome.failed} failed on Telegram's side` : "")
  );
  if (outcome.delivered === 0 && outcome.failed > 0) {
    throw new Error(`Treasurer report for ${month} reached nobody: Telegram failed for ${outcome.failed} of ${recipients.length}`);
  }
  await markReportSent(month);
  return outcome;
}

/**
 * `POST /treasurer/report/send-to-me` — the list for a month, to the person asking, in
 * Telegram. Lets a treasurer see what the end-of-month message looks like, and whether
 * the bot can reach them at all, without waiting for the 1st.
 */
export async function sendReportToMe(event: APIGatewayProxyEventV2) {
  const auth = await requireTreasurer(event);
  const { month } = parseJsonBody(event) as { month?: unknown };
  const reportMonth = month === undefined ? previousKyivMonth(new Date()) : parseMonth(month);

  const result = await deliver(Number(auth.userId), await reportMessages(reportMonth));
  const body: SendTreasurerReportResponse = { delivered: result === "sent" };
  return json(200, body);
}
