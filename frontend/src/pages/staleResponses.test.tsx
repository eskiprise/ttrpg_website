import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { deferred, mockApi } from "../test/api";
import { MONTHS, STATISTICS, SYSTEMS, game, gameMaster, system } from "../test/fixtures";
import { renderApp } from "../test/render";

const detail = (name: string, slug: string) => ({
  system: system({ systemId: slug, slug, name, description: `Про ${name}` }),
  averageScore: 8,
  gameMasters: [],
  games: [],
});

describe("an answer that arrives after the visitor has moved on is never shown", () => {
  it("system page: leaving for another system cancels the first request, and its answer is dropped", async () => {
    const alpha = deferred<unknown>();
    const api = mockApi({
      "GET /game-systems/alpha": () => alpha.promise,
      "GET /game-systems/beta": detail("Бета", "beta"),
    });
    const view = await renderApp("/game-systems/alpha");
    await waitFor(() => expect(api.requests()).toContain("GET /game-systems/alpha"));

    await view.navigate("/game-systems/beta");
    expect(await screen.findByRole("heading", { level: 1, name: "Бета" })).toBeInTheDocument();

    alpha.resolve(detail("Альфа", "alpha")); // far too late
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.getByRole("heading", { level: 1, name: "Бета" })).toBeInTheDocument();
    expect(screen.queryByText("Альфа")).not.toBeInTheDocument();
    expect(api.fetch.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it("game log: only the newest filter's results are shown, and the spinner stays until they are", async () => {
    const user = userEvent.setup();
    const slowFirst = deferred<unknown>();
    const slowSecond = deferred<unknown>();
    mockApi({
      "GET /game-masters": { gameMasters: [gameMaster()] },
      "GET /game-systems": { systems: SYSTEMS },
      "GET /game-log": ({ url }) => {
        const q = url.searchParams.get("q");
        if (q === "перше") return slowFirst.promise;
        if (q === "друге") return slowSecond.promise;
        return { games: [game({ pollId: "start", questionText: "Оцінка (D&D: Початкова)" })], hasMore: false, gamesPerMonth: MONTHS };
      },
    });
    await renderApp("/game-log");
    await screen.findByRole("link", { name: /Початкова/ });

    const search = screen.getByLabelText("Пошук за назвою");
    await user.type(search, "перше{Enter}");
    await user.clear(search);
    await user.type(search, "друге{Enter}"); // replaces the first request, which is cancelled

    await new Promise((resolve) => setTimeout(resolve, 30));
    // The cancelled request finishing must not switch the spinner off while the new one is out.
    expect(screen.getByText("Завантаження…")).toBeInTheDocument();

    slowSecond.resolve({ games: [game({ pollId: "second", questionText: "Оцінка (D&D: Друга гра)" })], hasMore: false, gamesPerMonth: MONTHS });
    expect(await screen.findByRole("link", { name: /Друга гра/ })).toBeInTheDocument();
    expect(screen.queryByText("Завантаження…")).not.toBeInTheDocument();

    slowFirst.resolve({ games: [game({ pollId: "old", questionText: "Оцінка (D&D: Застаріла)" })], hasMore: false, gamesPerMonth: MONTHS });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByRole("link", { name: /Застаріла/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Друга гра/ })).toBeInTheDocument();
  });

  it("statistics: the filter buttons stay off while figures load, so two requests can never overtake each other", async () => {
    const hold = deferred<unknown>();
    mockApi({
      "GET /game-masters": { gameMasters: [gameMaster()] },
      "GET /game-systems": { systems: SYSTEMS },
      "GET /statistics": () => hold.promise,
    });
    await renderApp("/statistics");

    expect(screen.getByRole("button", { name: "Застосувати" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Скинути" })).toBeDisabled();

    hold.resolve({ statistics: STATISTICS });
    await screen.findByText("237");
    expect(screen.getByRole("button", { name: "Застосувати" })).toBeEnabled();
  });
});

describe("a page that is left cancels what it asked for", () => {
  it.each([
    ["/about", "GET /media"],
    ["/game-masters", "GET /game-masters"],
    ["/game-systems", "GET /game-systems"],
    ["/statistics", "GET /statistics"],
  ])("%s", async (path, route) => {
    const hold = deferred<unknown>();
    const api = mockApi({ [route]: () => hold.promise });
    const view = await renderApp(path);
    await waitFor(() => expect(api.requests()).toContain(route));

    view.unmount();

    const signal = api.fetch.mock.calls.find(([url]) => String(url).endsWith(route.split(" ")[1]))![1].signal as AbortSignal;
    expect(signal.aborted).toBe(true);
  });
});
