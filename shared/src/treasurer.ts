import type { MonthlyPlayer, MonthlyPlayersSummary } from "./types";

/**
 * How the treasurer's list is written in words and money. One implementation for the two
 * places that print it — the "copy the list" button on the site and the message the bot
 * sends at the end of the month — so the two can never word it differently.
 *
 * Ukrainian on purpose: this text is pasted into the club's chat, whatever language the
 * site is shown in.
 */

const PLURALS = new Intl.PluralRules("uk");

/** "1 гра", "2 гри", "5 ігор": the count and the form of the word that goes with it. */
function counted(count: number, forms: { one: string; few: string; many: string }): string {
  const category = PLURALS.select(count);
  return `${count} ${category === "one" ? forms.one : category === "few" ? forms.few : forms.many}`;
}

export const peopleLabel = (count: number) => counted(count, { one: "учасник", few: "учасники", many: "учасників" });
export const gamesLabel = (count: number) => counted(count, { one: "гра", few: "гри", many: "ігор" });

/** "листопад 2026" for "2026-11" — the month name on its own, since with a year Ukrainian adds "р." to it. */
export function monthLabel(month: string): string {
  const [year, number] = month.split("-").map(Number);
  const name = new Intl.DateTimeFormat("uk", { month: "long", timeZone: "UTC" }).format(Date.UTC(year, number - 1, 1));
  return `${name} ${year}`;
}

/** The month `delta` months from `month`: ("2026-12", 1) is "2027-01", ("2027-01", -1) is "2026-12". */
export function shiftMonth(month: string, delta: number): string {
  const [year, number] = month.split("-").map(Number);
  const index = year * 12 + (number - 1) + delta;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

const MONEY = new Intl.NumberFormat("uk", {
  style: "currency",
  currency: "UAH",
  // "₴", as everywhere on the site — environments disagree on the default (some say "грн").
  currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** 1500 → "1 500 ₴". Rounds to the kopiyka, so 3 × 33.33 shows no floating-point dust. */
export const formatMoney = (amount: number): string => MONEY.format(amount);

/** "Олена Перша @olena": the @tag right after the name, so a pasted line mentions the person in Telegram. */
const withTag = (player: Pick<MonthlyPlayer, "name" | "username">): string =>
  player.username ? `${player.name} @${player.username}` : player.name;

/**
 * The month's participants as plain text, one per line, ready to paste into a message:
 *
 *     Учасники за листопад 2026: 3 учасники, 2 гри
 *     Іван Другий — 1 гра — 500 ₴
 *     Олена Перша @olena — 2 гри — 500 ₴
 *     Разом: 1 500 ₴
 *
 * The @tag goes right after the name, so a pasted line mentions the person in Telegram.
 * With no fee (`null`: the treasurer cleared the field) the money is left out.
 *
 * People on their first game, which is free, are not in the list or the total, but are named at
 * the very end, under their own heading, so the reader sees who was left out and why.
 */
export function formatPaymentList(summary: MonthlyPlayersSummary, fee: number | null): string {
  const title = `Учасники за ${monthLabel(summary.month)}`;
  // `?? []`: an answer from a server that is older than this code has no such list.
  const firstTimers = summary.firstTimers ?? [];
  const firstTimersBlock = firstTimers.length > 0 ? ["", "Грали вперше (безкоштовно):", ...firstTimers.map(withTag)] : [];

  if (summary.players.length === 0) {
    // Games were played, but only by people on their first one, which is free: say so rather than "nobody played".
    const head =
      summary.gamesCount > 0
        ? `${title}: платити нікому — усі, хто грав, були на першій грі, а вона безкоштовна.`
        : `${title}: ніхто не грав.`;
    return [head, ...firstTimersBlock].join("\n");
  }

  const lines = [
    `${title}: ${peopleLabel(summary.players.length)}, ${gamesLabel(summary.gamesCount)}`,
    ...summary.players.map((player) => {
      const parts = [withTag(player), gamesLabel(player.games.length)];
      if (fee !== null) parts.push(formatMoney(fee));
      return parts.join(" — ");
    }),
  ];
  if (fee !== null) lines.push(`Разом: ${formatMoney(summary.players.length * fee)}`);
  return [...lines, ...firstTimersBlock].join("\n");
}
