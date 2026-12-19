import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

/** Long admin lists (dozens of games/systems/media items) push the whole dashboard page
 * length way down — collapsed by default behind a summary count, opened on demand. */
export function CollapsibleList({ count, children }: { count: number; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <details className="group mt-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="text-ink-muted transition-transform group-open:rotate-90">
          ›
        </span>
        {t("admin.showList", { count })}
      </summary>
      <div className="mt-3 flex flex-col">{children}</div>
    </details>
  );
}
