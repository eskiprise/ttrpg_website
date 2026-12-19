import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MonthlyPlayer, MonthlyPlayersResponse } from "@ttrpg-club/shared";
import { apiFetch, isAbortError } from "../lib/api";
import { useAuth } from "../auth/AuthContext";
import { PageShell } from "../components/PageShell";
import { useSeo } from "../hooks/useSeo";

const PRICE_STORAGE_KEY = "ttrpg_treasurer_price_per_game";
/** The club's calendar: the API decides which month a game is in by Kyiv time, so dates are shown in it too. */
const TIME_ZONE = "Europe/Kiev";

type Month = string; // "YYYY-MM"

function monthOf(date: Date): Month {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(month: Month, delta: number): Month {
  const [year, number] = month.split("-").map(Number);
  return monthOf(new Date(year, number - 1 + delta, 1));
}

/** "вересень 2026" — the month name on its own, since with a year most locales add "р." to it. */
function monthLabel(month: Month, language: string): string {
  const [year, number] = month.split("-").map(Number);
  const name = new Intl.DateTimeFormat(language, { month: "long" }).format(new Date(year, number - 1, 1));
  return `${name} ${year}`;
}

/** What was typed in the price field as a number: "100", "99,5" and "99.5" all work; anything else is no price. */
function parsePrice(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 ? value : null;
}

function readStoredPrice(): string {
  try {
    return localStorage.getItem(PRICE_STORAGE_KEY) ?? "";
  } catch {
    return ""; // storage can be blocked (private mode) — then the price is simply not remembered
  }
}

export function Treasurer() {
  const { t, i18n } = useTranslation();
  const { idToken } = useAuth();
  useSeo({ title: t("seo.treasurer.title"), description: t("treasurer.intro"), path: "/treasurer", noindex: true });

  const thisMonth = monthOf(new Date());
  // The money is collected for the month that has just ended.
  const [month, setMonth] = useState<Month>(() => shiftMonth(thisMonth, -1));
  const [data, setData] = useState<MonthlyPlayersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [priceText, setPriceText] = useState(readStoredPrice);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    apiFetch<MonthlyPlayersResponse>(`/treasurer/players?month=${month}`, { token: idToken, signal: controller.signal })
      .then(setData)
      .catch((err) => {
        if (!isAbortError(err)) setError(err instanceof Error ? err.message : t("common.somethingWrong"));
      });
    return () => controller.abort();
  }, [idToken, month, t]);

  // A response for another month than the one on screen is not shown: right after a switch
  // the old month's list would sit under the new month's name.
  const shown = data?.month === month ? data : null;

  const price = parsePrice(priceText);
  const money = new Intl.NumberFormat(i18n.language, {
    style: "currency",
    currency: "UAH",
    // "₴", as in the price field's label — browsers disagree on the default (some say "грн").
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  /** Money for `games` games; the formatter rounds to the kopiyka, so 3 × 33,33 shows no floating-point dust. */
  const amountFor = (games: number) => money.format(games * (price ?? 0));
  const seats = shown?.players.reduce((sum, p) => sum + p.games.length, 0) ?? 0;

  function changePrice(text: string) {
    setPriceText(text);
    try {
      localStorage.setItem(PRICE_STORAGE_KEY, text);
    } catch {
      // not remembered, still works
    }
  }

  const formatDay = (iso: string) =>
    new Date(iso).toLocaleDateString(i18n.language, { day: "numeric", month: "short", timeZone: TIME_ZONE });

  /** The list as plain text, to paste into a message or a spreadsheet. */
  function asText(result: MonthlyPlayersResponse): string {
    const lines = [
      t("treasurer.listTitle", {
        month: monthLabel(result.month, i18n.language),
        players: t("treasurer.players", { count: result.players.length }),
        games: t("treasurer.games", { count: result.gamesCount }),
      }),
      ...result.players.map((p) => {
        const parts = [p.name, t("treasurer.games", { count: p.games.length })];
        if (price !== null) parts.push(amountFor(p.games.length));
        return parts.join(" — ");
      }),
    ];
    if (price !== null) lines.push(t("treasurer.listTotal", { amount: amountFor(seats) }));
    return lines.join("\n");
  }

  async function copy() {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(asText(shown));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(t("common.somethingWrong"));
    }
  }

  return (
    <PageShell width="wide">
      <h1 className="page-title">{t("treasurer.title")}</h1>
      <p className="mt-3 text-ink-muted">{t("treasurer.intro")}</p>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-2">
          <button type="button" className="secondary px-3" aria-label={t("treasurer.prevMonth")} onClick={() => setMonth(shiftMonth(month, -1))}>
            ‹
          </button>
          <span className="min-w-40 text-center font-display text-lg font-bold capitalize" aria-live="polite">
            {monthLabel(month, i18n.language)}
          </span>
          <button
            type="button"
            className="secondary px-3"
            aria-label={t("treasurer.nextMonth")}
            disabled={month >= thisMonth}
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            ›
          </button>
        </div>

        <label className="flex flex-col gap-1 text-sm text-ink-muted">
          {t("treasurer.priceLabel")}
          <input
            className="w-36"
            inputMode="decimal"
            placeholder={t("treasurer.pricePlaceholder")}
            value={priceText}
            onChange={(e) => changePrice(e.target.value)}
          />
        </label>
      </div>

      {error && <p className="mt-6 text-accent">{error}</p>}
      {!shown && !error && <p className="mt-6 text-ink-muted">{t("common.loading")}</p>}

      {shown && (
        <>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <p className="font-semibold">
              {t("treasurer.players", { count: shown.players.length })} · {t("treasurer.games", { count: shown.gamesCount })}
              {price !== null && shown.players.length > 0 && (
                <span className="ml-3 text-accent">{t("treasurer.total", { amount: amountFor(seats) })}</span>
              )}
            </p>
            {shown.players.length > 0 && (
              <button type="button" className="secondary text-sm" onClick={copy}>
                {copied ? t("treasurer.copied") : t("treasurer.copy")}
              </button>
            )}
          </div>

          {shown.players.length === 0 ? (
            <p className="mt-4 text-ink-muted">{t("treasurer.none")}</p>
          ) : (
            <ul className="mt-2 flex flex-col">
              {shown.players.map((player) => (
                <PlayerRow key={player.telegramUserId} player={player} amount={price === null ? null : amountFor(player.games.length)} formatDay={formatDay} />
              ))}
            </ul>
          )}
        </>
      )}
    </PageShell>
  );
}

function PlayerRow({ player, amount, formatDay }: { player: MonthlyPlayer; amount: string | null; formatDay: (iso: string) => string }) {
  const { t } = useTranslation();
  return (
    <li className="border-b border-border py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{player.name}</p>
          <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
            {player.username && (
              <a href={`https://t.me/${player.username}`} target="_blank" rel="noreferrer">
                @{player.username}
              </a>
            )}
            {player.username && player.contact && " · "}
            {player.contact}
          </p>
        </div>
        <div className="flex-shrink-0 text-right">
          <p className="font-numeric font-bold tabular-nums">{t("treasurer.games", { count: player.games.length })}</p>
          {amount && <p className="text-sm font-semibold text-accent">{amount}</p>}
        </div>
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-ink-muted">{t("treasurer.showGames")}</summary>
        <ul className="mt-2 flex flex-col gap-1">
          {player.games.map((game) => (
            <li key={game.pollId} className="flex gap-3">
              <span className="w-14 flex-shrink-0 text-ink-muted">{formatDay(game.playedAt)}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{game.title}</span>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}
