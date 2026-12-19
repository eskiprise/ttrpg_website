import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { CLUB_MEMBERS_ONLY_ERROR } from "@ttrpg-club/shared";
import { fail, mockApi } from "../../test/api";
import { renderApp } from "../../test/render";

const MEMBERS_ONLY = "Mini App доступний лише учасникам чату клубу. Приєднайтесь до чату й відкрийте його знову.";

beforeEach(() => {
  // What Telegram puts on the page when the Mini App is opened from the bot.
  Object.assign(window, {
    telegramSdkReady: Promise.resolve(),
    Telegram: { WebApp: { initData: "signed-init-data", initDataUnsafe: {}, ready: () => undefined, expand: () => undefined } },
  });
});

/** Every screen that asks the API for the club's data, and the request it makes. */
const screens: [string, string, string][] = [
  ["the home screen", "/telegram", "POST /telegram/stats"],
  ["the list of all games", "/telegram/games/all", "POST /telegram/games/all"],
  ["the list of games played", "/telegram/games/played", "POST /telegram/games/played"],
  ["the list of games run", "/telegram/games/conducted", "POST /telegram/games/conducted"],
  ["a game with its voters", "/telegram/game/p1", "POST /telegram/games/p1/voters"],
  ["the feedback a GM received", "/telegram/feedback/mine", "POST /telegram/feedback/mine"],
  ["the leaderboard", "/telegram/leaderboard", "POST /telegram/leaderboard"],
  ["the achievements", "/telegram/achievements", "POST /telegram/achievements"],
  ["the feedback form", "/telegram/feedback/p1", "POST /telegram/feedback/eligibility"],
];

describe("a Mini App visitor who is not in the club chat", () => {
  it.each(screens)("is told so, in Ukrainian, on %s", async (_name, path, request) => {
    mockApi({ [request]: fail(403, CLUB_MEMBERS_ONLY_ERROR) });
    await renderApp(path);
    expect(await screen.findByText(MEMBERS_ONLY)).toBeInTheDocument();
    expect(screen.queryByText(CLUB_MEMBERS_ONLY_ERROR)).not.toBeInTheDocument();
  });

  it("is told so when sending feedback, too", async () => {
    mockApi({
      "POST /telegram/feedback/eligibility": { eligibility: { eligible: true, alreadySubmitted: false } },
      "POST /telegram/feedback": fail(403, CLUB_MEMBERS_ONLY_ERROR),
    });
    const user = userEvent.setup();
    await renderApp("/telegram/feedback/p1");

    for (const rating of await screen.findAllByRole("button", { name: "8" })) await user.click(rating);
    await user.click(screen.getByRole("button", { name: "Надіслати фідбек" }));

    expect(await screen.findByText(MEMBERS_ONLY)).toBeInTheDocument();
  });

  it("still sees other errors as the server worded them", async () => {
    mockApi({ "POST /telegram/stats": fail(500, "Something broke") });
    await renderApp("/telegram");
    expect(await screen.findByText("Something broke")).toBeInTheDocument();
    expect(screen.queryByText(MEMBERS_ONLY)).not.toBeInTheDocument();
  });
});
