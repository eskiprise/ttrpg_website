import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { GameSystemListResponse, GameSystemWithCount, UnmatchedGame } from "@ttrpg-club/shared";
import { apiFetch } from "../../lib/api";
import { uploadGameSystemCover } from "../../lib/uploads";
import { SystemCover } from "../../components/SystemCover";
import { CollapsibleList } from "./CollapsibleList";

/** "D&D, DnD , ДнД" → ["D&D", "DnD", "ДнД"] — the API trims and de-duplicates too. */
function parseAliases(text: string): string[] {
  return text.split(",").map((a) => a.trim()).filter(Boolean);
}

const COVER_ACCEPT = "image/jpeg,image/png,image/webp";

export function AddGameSystem({ token, onAdded }: { token: string | null; onAdded: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [aliases, setAliases] = useState("");
  const [cover, setCover] = useState<File | null>(null);
  const [coverInputKey, setCoverInputKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const imageUrl = cover ? await uploadGameSystemCover(cover, token) : undefined;
      await apiFetch("/admin/game-systems", {
        method: "POST",
        token,
        body: { name, description, aliases: parseAliases(aliases), imageUrl },
      });
      setName("");
      setDescription("");
      setAliases("");
      setCover(null);
      setCoverInputKey((k) => k + 1); // file inputs can't be cleared by value
      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.somethingWrong"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-6">
      <h2 className="text-xl font-bold">{t("admin.addSystemTitle")}</h2>
      <div className="mt-3 flex flex-col gap-2">
        <input placeholder={t("admin.systemNamePlaceholder")} value={name} onChange={(e) => setName(e.target.value)} />
        <textarea placeholder={t("admin.descriptionPlaceholder")} value={description} onChange={(e) => setDescription(e.target.value)} />
        <input placeholder={t("admin.aliasesPlaceholder")} value={aliases} onChange={(e) => setAliases(e.target.value)} />
        <label className="flex flex-col gap-1 text-sm text-ink-muted">
          {t("admin.coverLabel")}
          <input
            key={coverInputKey}
            type="file"
            accept={COVER_ACCEPT}
            onChange={(e) => setCover(e.target.files?.[0] ?? null)}
            className="max-w-full text-sm"
          />
        </label>
        {error && <p className="text-accent">{error}</p>}
        <button type="button" onClick={submit} disabled={busy || !name.trim()}>
          {t("admin.addSystem")}
        </button>
      </div>
    </div>
  );
}

function GameSystemRow({
  system,
  token,
  onChanged,
}: {
  system: GameSystemWithCount;
  token: string | null;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(system.name);
  const [description, setDescription] = useState(system.description);
  const [aliases, setAliases] = useState((system.aliases ?? []).join(", "));
  const [slug, setSlug] = useState(system.slug);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, doneMessage: string) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await action();
      setStatus(doneMessage);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.somethingWrong"));
    } finally {
      setBusy(false);
    }
  }

  const patch = (body: object) =>
    apiFetch(`/admin/game-systems/${system.systemId}`, { method: "PATCH", token, body });

  function save() {
    // The slug only goes along when it was actually edited — every save fixes the
    // current one server-side anyway (see updateGameSystem).
    const slugEdit = slug.trim() !== system.slug ? { slug: slug.trim() } : {};
    run(() => patch({ name, description, aliases: parseAliases(aliases), ...slugEdit }), t("admin.saved"));
  }

  // A cover is saved as soon as it's uploaded — no second "remember to press Save" step.
  function onCoverSelected(file: File | undefined) {
    if (!file) return;
    run(async () => patch({ imageUrl: await uploadGameSystemCover(file, token) }), t("admin.coverSaved"));
  }

  function remove() {
    if (!window.confirm(t("admin.confirmDeleteSystem", { name: system.name }))) return;
    run(() => apiFetch(`/admin/game-systems/${system.systemId}`, { method: "DELETE", token }), t("admin.saved"));
  }

  return (
    <details className="group border-b border-border py-3 last:border-b-0">
      <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        <span className="h-12 w-9 flex-shrink-0 overflow-hidden rounded-md border border-border">
          <SystemCover system={system} size="thumb" />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{system.name}</span>
        <span className="flex-shrink-0 text-sm text-ink-muted">
          {t("gameSystems.games", { count: system.sessionCount ?? 0 })}
        </span>
        <span aria-hidden="true" className="text-ink-muted transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>

      <div className="mt-4 flex flex-col gap-3 sm:pl-12">
        <label className="flex flex-col gap-1 text-sm text-ink-muted">
          {t("admin.systemNameLabel")}
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-ink-muted">
          {t("admin.descriptionPlaceholder")}
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-ink-muted">
          {t("admin.aliasesLabel")}
          <input value={aliases} placeholder={t("admin.aliasesPlaceholder")} onChange={(e) => setAliases(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm text-ink-muted">
          {t("admin.slugLabel")}
          <input value={slug} spellCheck={false} autoCapitalize="none" onChange={(e) => setSlug(e.target.value)} />
          <span className="text-xs">{t("admin.slugHint")}</span>
        </label>
        <div className="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
          <label className="flex flex-col gap-1">
            {system.imageUrl ? t("admin.replaceCover") : t("admin.coverLabel")}
            <input
              type="file"
              accept={COVER_ACCEPT}
              disabled={busy}
              onChange={(e) => onCoverSelected(e.target.files?.[0])}
              className="max-w-full text-sm"
            />
          </label>
          {system.imageUrl && (
            <button type="button" className="secondary" disabled={busy} onClick={() => run(() => patch({ imageUrl: "" }), t("admin.saved"))}>
              {t("admin.removeCover")}
            </button>
          )}
        </div>
        {error && <p className="text-sm text-accent">{error}</p>}
        {status && <p className="text-sm text-accent">{status}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !name.trim()} onClick={save}>
            {t("admin.save")}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={remove}>
            {t("admin.deleteSystem")}
          </button>
        </div>
      </div>
    </details>
  );
}

export function GameSystemsAdmin({ token, tick, reload }: { token: string | null; tick: number; reload: () => void }) {
  const { t } = useTranslation();
  const [systems, setSystems] = useState<GameSystemWithCount[] | null>(null);
  const [unmatched, setUnmatched] = useState<UnmatchedGame[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<GameSystemListResponse>("/game-systems", { token })
      .then((data) => {
        setSystems(data.systems);
        setUnmatched(data.unmatched ?? []);
      })
      .catch((err) => setError(err.message));
  }, [token, tick]);

  return (
    <div className="rounded-xl border border-border bg-surface p-6">
      <h2 className="text-xl font-bold">{t("admin.systemsTitle")}</h2>
      <p className="mt-2 text-sm text-ink-muted">{t("admin.systemsHint")}</p>
      {error && <p className="mt-3 text-accent">{error}</p>}
      {systems?.length === 0 && <p className="mt-3 text-ink-muted">{t("gameSystems.none")}</p>}
      {(systems?.length ?? 0) > 0 && (
        <CollapsibleList count={systems!.length}>
          {systems!.map((system) => (
            <GameSystemRow key={system.systemId} system={system} token={token} onChanged={reload} />
          ))}
        </CollapsibleList>
      )}

      {unmatched.length > 0 && (
        <div className="mt-6 border-t border-border pt-5">
          <h3 className="font-bold">{t("admin.unmatchedTitle")}</h3>
          <p className="mt-1 text-sm text-ink-muted">{t("admin.unmatchedHint")}</p>
          <ul className="mt-3 flex flex-col gap-1.5 text-sm">
            {unmatched.map((game) => (
              <li key={game.prefix} className="flex gap-3">
                <span className="w-6 flex-shrink-0 text-right font-numeric text-xs font-bold text-accent tabular-nums">
                  {game.count}
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-medium">{game.prefix}</span>
                  {game.exampleTitle !== game.prefix && <span className="text-ink-muted"> — {game.exampleTitle}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
