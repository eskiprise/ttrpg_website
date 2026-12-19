import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  formatMoney,
  formatPaymentList,
  gamesLabel,
  monthLabel,
  peopleLabel,
  shiftMonth,
} from "@ttrpg-club/shared";
import type { MonthlyPlayer, MonthlyPlayersResponse, SendTreasurerReportResponse } from "@ttrpg-club/shared";
import { apiFetch, isAbortError } from "../lib/api";
import { useAuth } from "../auth/AuthContext";
import { PageShell } from "../components/PageShell";
import { useSeo } from "../hooks/useSeo";

/** The club's calendar: the API decides which month a game is in by Kyiv time, so dates are shown in it too. */
const TIME_ZONE = "Europe/Kiev";

type Month = string; // "YYYY-MM"

function monthOf(date: Date): Month {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** What was typed in the fee field as a number: "500", "99,5" and "99.5" all work; anything else is no fee. */
function parseFee(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function Treasurer() {
  const { t, i18n } = useTranslation();
  const { idToken } = useAuth();
  /** The bot that writes to the treasurers: the same one people log in with. Unset on a build that has none. */
  const botUsername = import.meta.env.VITE_TELEGRAM_BOT_USERNAME;
  useSeo({ title: t("seo.treasurer.title"), description: t("treasurer.intro"), path: "/treasurer", noindex: true });

  const thisMonth = monthOf(new Date());
  // The money is collected for the month that has just ended.
  const [month, setMonth] = useState<Month>(() => shiftMonth(thisMonth, -1));
  const [data, setData] = useState<MonthlyPlayersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The club's fee as the server has it — the one the end-of-month message uses. Null until the first answer. */
  const [savedFee, setSavedFee] = useState<number | null>(null);
  /** What was typed in the fee field; null while nothing has been, so the field follows the saved fee. */
  const [typedFee, setTypedFee] = useState<string | null>(null);
  const [feeStatus, setFeeStatus] = useState<"idle" | "saving" | "saved">("idle");
  /** Players whose list of games is open — one set, so "expand all" and the individual toggles agree. */
  const [openIds, setOpenIds] = useState<ReadonlySet<number>>(new Set());
  const [copied, setCopied] = useState(false);
  const [telegramStatus, setTelegramStatus] = useState<"idle" | "sending" | "sent" | "not-started" | "failed">("idle");

  useEffect(() => {
    setOpenIds(new Set()); // another month, another people: start with everything folded
    setTelegramStatus("idle");
  }, [month]);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    apiFetch<MonthlyPlayersResponse>(`/treasurer/players?month=${month}`, { token: idToken, signal: controller.signal })
      .then((result) => {
        setData(result);
        setSavedFee(result.monthlyFee);
      })
      .catch((err) => {
        if (!isAbortError(err)) setError(err instanceof Error ? err.message : t("common.somethingWrong"));
      });
    return () => controller.abort();
  }, [idToken, month, t]);

  // A response for another month than the one on screen is not shown: right after a switch
  // the old month's list would sit under the new month's name.
  const shown = data?.month === month ? data : null;
  // `?? []`: an answer from a server older than this page has no such list (the two are deployed a minute apart).
  const firstTimers = shown?.firstTimers ?? [];

  const feeText = typedFee ?? (savedFee === null ? "" : String(savedFee));
  const fee = parseFee(feeText);
  /** `people` times the fee, written as money; the formatter rounds to the kopiyka, so 3 × 33,33 shows no floating-point dust. */
  const amountFor = (people: number) => formatMoney(people * (fee ?? 0));
  /** A fee worth saving: a real amount, and not what is saved already. */
  const canSaveFee = fee !== null && fee > 0 && fee !== savedFee && feeStatus !== "saving";

  function changeFee(text: string) {
    setTypedFee(text);
    setFeeStatus("idle");
  }

  async function saveFee() {
    if (fee === null || !canSaveFee) return;
    setFeeStatus("saving");
    try {
      const saved = await apiFetch<{ monthlyFee: number }>("/treasurer/settings", {
        method: "PATCH",
        token: idToken,
        body: { monthlyFee: fee },
      });
      setSavedFee(saved.monthlyFee);
      setTypedFee(null); // the field shows what the server kept (it rounds to the kopiyka)
      setFeeStatus("saved");
      window.setTimeout(() => setFeeStatus("idle"), 2000);
    } catch (err) {
      setFeeStatus("idle");
      setError(err instanceof Error ? err.message : t("common.somethingWrong"));
    }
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

  async function copy() {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(formatPaymentList(shown, fee));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(t("common.somethingWrong"));
    }
  }

  /** The list for the month on screen, as a private message from the bot — what the end-of-month message looks like, and whether the bot can reach this person at all. */
  async function sendToTelegram() {
    setTelegramStatus("sending");
    try {
      const result = await apiFetch<SendTreasurerReportResponse>("/treasurer/report/send-to-me", {
        method: "POST",
        token: idToken,
        body: { month },
      });
      setTelegramStatus(result.delivered ? "sent" : "not-started");
    } catch {
      setTelegramStatus("failed");
    }
  }

  return (
    <PageShell width="wide">
      <h1 className="page-title">{t("treasurer.title")}</h1>
      <p className="mt-3 text-ink-muted">{t("treasurer.intro")}</p>
      <p className="mt-2 text-sm text-ink-muted">
        {t("treasurer.autoReport")}{" "}
        {botUsername && (
          <a href={`https://t.me/${botUsername}`} target="_blank" rel="noreferrer">
            {t("treasurer.openBot")}
          </a>
        )}
      </p>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-2">
          <button type="button" className="secondary px-3" aria-label={t("treasurer.prevMonth")} onClick={() => setMonth(shiftMonth(month, -1))}>
            ‹
          </button>
          <span className="min-w-40 text-center font-display text-lg font-bold capitalize" aria-live="polite">
            {monthLabel(month)}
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

        <div className="flex items-end gap-2">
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
          {canSaveFee && (
            <button type="button" className="secondary text-sm" onClick={saveFee}>
              {t("treasurer.saveFee")}
            </button>
          )}
          {feeStatus === "saving" && <span className="pb-2 text-sm text-ink-muted">{t("treasurer.saving")}</span>}
          {feeStatus === "saved" && <span className="pb-2 text-sm text-ink-muted">{t("treasurer.feeSaved")}</span>}
        </div>
      </div>
      <p className="mt-2 text-sm text-ink-muted">{t("treasurer.feeHint")}</p>

      {error && <p className="mt-6 text-accent">{error}</p>}
      {!shown && !error && <p className="mt-6 text-ink-muted">{t("common.loading")}</p>}

      {shown && (
        <>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <p className="font-semibold">
              {peopleLabel(shown.players.length)} · {gamesLabel(shown.gamesCount)}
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
                <button type="button" className="secondary text-sm" disabled={telegramStatus === "sending"} onClick={sendToTelegram}>
                  {telegramStatus === "sending" ? t("treasurer.sending") : t("treasurer.sendToMe")}
                </button>
              </div>
            )}
          </div>
          {telegramStatus === "sent" && (
            <p className="mt-2 text-sm text-ink-muted" role="status">
              {t("treasurer.sentToMe")}
            </p>
          )}
          {telegramStatus === "not-started" && (
            <p className="mt-2 text-sm text-accent" role="alert">
              {t("treasurer.notStarted")}{" "}
              {botUsername && (
                <a href={`https://t.me/${botUsername}`} target="_blank" rel="noreferrer">
                  {t("treasurer.openBot")}
                </a>
              )}
            </p>
          )}
          {telegramStatus === "failed" && (
            <p className="mt-2 text-sm text-accent" role="alert">
              {t("treasurer.sendFailed")}
            </p>
          )}

          {shown.players.length === 0 ? (
            <p className="mt-4 text-ink-muted">{t(shown.gamesCount > 0 ? "treasurer.onlyFirstGames" : "treasurer.none")}</p>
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

          {firstTimers.length > 0 && (
            <section className="mt-8">
              <h2 className="text-lg font-semibold">{t("treasurer.firstTimers")}</h2>
              <ul className="mt-2 flex flex-col">
                {firstTimers.map((player) => (
                  <PlayerRow
                    key={player.telegramUserId}
                    player={player}
                    amount={null}
                    formatDay={formatDay}
                    open={openIds.has(player.telegramUserId)}
                    onToggle={(open) => setOpen(player.telegramUserId, open)}
                  />
                ))}
              </ul>
            </section>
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
          <p className="font-numeric font-bold tabular-nums">{gamesLabel(player.games.length)}</p>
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
