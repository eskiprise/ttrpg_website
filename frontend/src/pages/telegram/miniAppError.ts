import { CLUB_MEMBERS_ONLY_ERROR } from "@ttrpg-club/shared";

/**
 * What a Mini App screen shows when a request fails. The server's own message is shown as
 * it is — except the one that matters to a visitor: "you are not in the club chat". That
 * one is said in the app's own words, with what to do about it, instead of in English.
 */
export function miniAppErrorText(err: unknown, t: (key: string) => string): string {
  if (err instanceof Error && err.message === CLUB_MEMBERS_ONLY_ERROR) return t("telegramApp.membersOnly");
  return err instanceof Error ? err.message : t("common.somethingWrong");
}
