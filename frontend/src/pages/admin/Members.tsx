import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { User } from "@ttrpg-club/shared";
import { apiFetch } from "../../lib/api";
import { useReload } from "./useReload";

function initials(firstName: string, lastName: string) {
  return `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();
}

export function Members({ token }: { token: string | null }) {
  const { t } = useTranslation();
  const { tick, reload } = useReload();
  const [users, setUsers] = useState<User[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ users: User[] }>("/admin/users", { token })
      .then((data) => setUsers(data.users))
      .catch((err) => setError(err.message));
  }, [token, tick]);

  async function toggleDm(user: User) {
    const nextRoles = user.roles.includes("dm")
      ? user.roles.filter((r) => r !== "dm")
      : [...user.roles, "dm" as const];
    setError(null);
    try {
      await apiFetch(`/admin/users/${user.userId}/roles`, {
        method: "PATCH",
        token,
        body: { roles: nextRoles },
      });
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.somethingWrong"));
    }
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-6">
      <h2 className="text-xl font-bold">{t("admin.membersTitle")}</h2>
      {error && <p className="mt-3 text-accent">{error}</p>}
      <div className="mt-3 flex flex-col">
        {users?.map((u) => (
          <div key={u.userId} className="flex items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-surface-2 font-display text-sm font-bold text-accent">
                {initials(u.firstName, u.lastName)}
              </div>
              <div className="min-w-0">
                <p className="truncate font-medium">{u.firstName} {u.lastName}</p>
                <p className="truncate text-sm text-ink-muted">{u.telegramOrViberContact}</p>
              </div>
            </div>
            <label className="flex flex-shrink-0 items-center gap-2 text-sm">
              <input type="checkbox" checked={u.roles.includes("dm")} onChange={() => toggleDm(u)} />
              {t("admin.gameMasterCheckbox")}
            </label>
          </div>
        ))}
      </div>
    </div>
  );
}
