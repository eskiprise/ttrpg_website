import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SignupRequest } from "@ttrpg-club/shared";
import { ApiError, apiFetch } from "../../lib/api";
import { useReload } from "./useReload";

export function SignupRequests({ token }: { token: string | null }) {
  const { t } = useTranslation();
  const { tick, reload } = useReload();
  const [requests, setRequests] = useState<SignupRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ requests: SignupRequest[] }>("/admin/signup-requests", { token })
      .then((data) => setRequests(data.requests))
      .catch((err) => setError(err.message));
  }, [token, tick]);

  async function acknowledge(requestId: string) {
    setError(null);
    try {
      await apiFetch(`/admin/signup-requests/${requestId}/acknowledge`, {
        method: "POST",
        token,
      });
    } catch (err) {
      // 409 = another admin already handled it — not worth an error, the reload below
      // simply drops it from the list.
      if (!(err instanceof ApiError && err.status === 409)) {
        setError(err instanceof Error ? err.message : t("common.somethingWrong"));
      }
    }
    reload();
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-6">
      <h2 className="text-xl font-bold">{t("admin.signupRequestsTitle")}</h2>
      {error && <p className="mt-3 text-accent">{error}</p>}
      {requests?.length === 0 && <p className="mt-3 text-ink-muted">{t("admin.noPendingRequests")}</p>}
      <div className="mt-3 flex flex-col">
        {requests?.map((r) => (
          <div
            key={r.requestId}
            className="flex flex-col gap-2 border-b border-border py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="font-medium">{[r.firstName, r.lastName].filter(Boolean).join(" ")}</p>
              <p className="truncate text-sm text-ink-muted">
                {[r.telegramOrViberContact, r.phone, r.email].filter(Boolean).join(" · ")}
              </p>
            </div>
            <button type="button" className="flex-shrink-0 self-start sm:self-auto" onClick={() => acknowledge(r.requestId)}>
              {t("admin.acknowledge")}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
