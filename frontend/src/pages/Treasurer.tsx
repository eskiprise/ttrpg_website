import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MonthlyPlayer, MonthlyPlayersResponse } from "@ttrpg-club/shared";
import { apiFetch, isAbortError } from "../lib/api";
import { readStored, writeStored } from "../lib/storage";
import { useAuth } from "../auth/AuthContext";
import { PageShell } from "../components/PageShell";
import { useSeo } from "../hooks/useSeo";

/** The club is a monthly subscription: everyone who played in the month pays the same, however many games that was. */
const FEE_STORAGE_KEY = "ttrpg_treasurer_monthly_fee";
const DEFAULT_FEE = "500";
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

/** What was typed in the fee field as a number: "500", "99,5" and "99.5" all work; anything else is no fee. */
function parseFee(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 ? value : null;
}

function readStoredFee(): string {
  // A fee the treasurer cleared stays cleared ("" is stored, not missing); with the
  // browser's storage blocked there is nothing stored, so it starts from the default.
  return readStored(FEE_STORAGE_KEY) ?? DEFAULT_FEE;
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
  const [feeText, setFeeText] = useState(readStoredFee);
  /** Players whose list of games is open — one set, so "expand all" and the individual toggles agree. */
  const [openIds, setOpenIds] = useState<ReadonlySet<number>>(new Set());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setOpenIds(new Set()); // another month, another people: start with everything folded
  }, [month]);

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

  const fee = parseFee(feeText);
  const money = new Intl.NumberFormat(i18n.language, {
    style: "currency",
    currency: "UAH",
    // "₴", as in the fee field's label — browsers disagree on the default (some say "грн").
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  /** `people` times the fee; the formatter rounds to the kopiyka, so 3 × 33,33 shows no floating-point dust. */
  const amountFor = (people: number) => money.format(people * (fee ?? 0));

  function changeFee(text: string) {
    setFeeText(text);
    writeStored(FEE_STORAGE_KEY, text);
  }

  const allOpen = !!shown && shown.players.length > 0 && shown.players.every((p) => openIds.has(p.telegramUserId));
  function toggleAll() {
    setOpenIds(allOpen || !shown ? new Set() : new Set(shown.players.map((p) => p.telegramUserId)));
  }
  function setOpen(id: number, open: boolean) {
    setOpenIds((prev) => {
      if (prev.has(id) === open) return prev;
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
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
        // The @tag goes right after the name, so a pasted line mentions the person in Telegram.
        const parts = [p.username ? `${p.name} @${p.username}` : p.name, t("treasurer.games", { count: p.games.length })];
        if (fee !== null) parts.push(amountFor(1));
        return parts.join(" — ");
      }),
    ];
    if (fee !== null) lines.push(t("treasurer.listTotal", { amount: amountFor(result.players.length) }));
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
          {t("treasurer.feeLabel")}
          <input
            className="w-36"
            inputMode="decimal"
            placeholder={t("treasurer.feePlaceholder")}
            value={feeText}
            onChange={(e) => changeFee(e.target.value)}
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
              {fee !== null && shown.players.length > 0 && (
                <span className="ml-3 text-accent">{t("treasurer.total", { amount: amountFor(shown.players.length) })}</span>
              )}
            </p>
            {shown.players.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="secondary text-sm" aria-pressed={allOpen} onClick={toggleAll}>
                  {allOpen ? t("treasurer.collapseAll") : t("treasurer.expandAll")}
                </button>
                <button type="button" className="secondary text-sm" onClick={copy}>
                  {copied ? t("treasurer.copied") : t("treasurer.copy")}
                </button>
              </div>
            )}
          </div>

          {shown.players.length === 0 ? (
            <p className="mt-4 text-ink-muted">{t("treasurer.none")}</p>
          ) : (
            <ul className="mt-2 flex flex-col">
              {shown.players.map((player) => (
                <PlayerRow
                  key={player.telegramUserId}
                  player={player}
                  amount={fee === null ? null : amountFor(1)}
                  formatDay={formatDay}
                  open={openIds.has(player.telegramUserId)}
                  onToggle={(open) => setOpen(player.telegramUserId, open)}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </PageShell>
  );
}

function PlayerRow({
  player,
  amount,
  formatDay,
  open,
  onToggle,
}: {
  player: MonthlyPlayer;
  amount: string | null;
  formatDay: (iso: string) => string;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <li className="border-b border-border py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">
            {player.name}
            {player.games.some((game) => game.asMaster) && (
              <>
                {" "}
                <span className="rounded-full border border-border px-2 py-0.5 align-middle text-xs font-normal text-ink-muted">
                  {t("treasurer.master")}
                </span>
              </>
            )}
          </p>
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
      <details className="mt-2 text-sm" open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
        <summary className="cursor-pointer text-ink-muted">{t("treasurer.showGames")}</summary>
        <ul className="mt-2 flex flex-col gap-1">
          {player.games.map((game) => (
            <li key={game.pollId} className="flex gap-3">
              <span className="w-14 flex-shrink-0 text-ink-muted">{formatDay(game.playedAt)}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {game.title}
                {game.asMaster && <span className="block text-xs text-ink-muted">{t("treasurer.ranIt")}</span>}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}
