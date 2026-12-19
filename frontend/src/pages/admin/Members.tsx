import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Role, User } from "@ttrpg-club/shared";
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

  /** Gives the role or takes it away; the person's other roles stay as they are. */
  async function toggleRole(user: User, role: Role) {
    const nextRoles = user.roles.includes(role)
      ? user.roles.filter((r) => r !== role)
      : [...user.roles, role];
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
            <div className="flex flex-shrink-0 flex-col gap-1 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={u.roles.includes("dm")} onChange={() => toggleRole(u, "dm")} />
                {t("admin.gameMasterCheckbox")}
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={u.roles.includes("treasurer")} onChange={() => toggleRole(u, "treasurer")} />
                {t("admin.treasurerCheckbox")}
              </label>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
