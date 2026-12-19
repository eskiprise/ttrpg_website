import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SiteSettings } from "@ttrpg-club/shared";
import { apiFetch, isAbortError } from "../../lib/api";

export function AnonymizeToggle({ token }: { token: string | null }) {
  const { t } = useTranslation();
  // null until the current setting is known: showing a guess would let an admin "turn on"
  // something that is already on, and leave it off by accident.
  const [checked, setChecked] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch<{ settings?: SiteSettings }>("/me", { token, signal: controller.signal })
      .then((data) => setChecked(data.settings?.anonymizeLoggedOutView ?? true))
      .catch((err) => {
        if (!isAbortError(err)) setError(err instanceof Error ? err.message : t("common.somethingWrong"));
      });
    return () => controller.abort();
  }, [token, t]);

  async function toggle() {
    const next = !checked;
    setError(null);
    try {
      await apiFetch("/admin/settings/anonymize-toggle", {
        method: "PATCH",
        token,
        body: { anonymizeLoggedOutView: next },
      });
      setChecked(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.somethingWrong"));
    }
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-6">
      <h2 className="text-xl font-bold">{t("admin.anonymizeTitle")}</h2>
      <label className="mt-3 flex items-center gap-2">
        <input type="checkbox" checked={checked ?? false} disabled={checked === null} onChange={toggle} />
        {t("admin.anonymizeLabel")}
      </label>
      {error && <p className="mt-3 text-accent">{error}</p>}
    </div>
  );
}
