import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/AuthContext";
import { useSeo } from "../../hooks/useSeo";
import { AnonymizeToggle } from "./AnonymizeToggle";
import { GameSystemsAdmin, AddGameSystem } from "./GameSystemsAdmin";
import { GamesAdmin } from "./GamesAdmin";
import { Members } from "./Members";
import { MediaAdmin } from "./MediaAdmin";
import { SignupRequests } from "./SignupRequests";
import { useReload } from "./useReload";

export function AdminDashboard() {
  const { t } = useTranslation();
  useSeo({ title: t("seo.admin.title"), description: t("admin.title"), path: "/admin", noindex: true });
  const { idToken } = useAuth();
  const { tick, reload } = useReload();

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-12 sm:py-16">
      <h1 className="page-title">{t("admin.title")}</h1>
      {/* Left column: things with lists that grow (people, systems). Right column: settings and
          one-off actions, which stay short regardless of data volume — pairing them
          this way keeps both columns roughly balanced instead of one giant stack. */}
      <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="flex flex-col gap-6">
          <SignupRequests token={idToken} />
          <Members token={idToken} />
          <GameSystemsAdmin token={idToken} tick={tick} reload={reload} />
          <GamesAdmin token={idToken} tick={tick} reload={reload} />
          <MediaAdmin token={idToken} tick={tick} reload={reload} />
        </div>
        <div className="flex flex-col gap-6">
          <AnonymizeToggle token={idToken} />
          <AddGameSystem token={idToken} onAdded={reload} />
        </div>
      </div>
    </div>
  );
}
