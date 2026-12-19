import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fail, mockApi, type MockedApi } from "../test/api";
import { MONTHS, SYSTEMS, game, gameMaster } from "../test/fixtures";
import { renderApp } from "../test/render";

const GAMES = [
  game({ pollId: "p3", questionText: "Оцінка (D&D: Ліс)", averageScore: 9 }),
  game({ pollId: "p2", questionText: "Оцінка (Delta Green: Справа)", averageScore: null, playerCount: 0 }),
  game({ pollId: "p1", questionText: "Оцінка (D&D: Шахти)", averageScore: 8.5 }),
];

function logApi(over: { games?: typeof GAMES; hasMore?: boolean } = {}) {
  return {
    "GET /game-masters": { gameMasters: [gameMaster(), gameMaster({ userId: "222", firstName: "Петро", lastName: "Ведучий" })] },
    "GET /game-systems": { systems: SYSTEMS },
    "GET /game-log": { games: over.games ?? GAMES, hasMore: over.hasMore ?? false, gamesPerMonth: MONTHS },
  };
}

/** The query string of the most recent /game-log request. */
function lastQuery(api: MockedApi): URLSearchParams {
  const urls = api.fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/game-log"));
  return new URL(urls.at(-1)!).searchParams;
}

const gameLogRequests = (api: MockedApi) => api.fetch.mock.calls.filter(([url]) => String(url).includes("/game-log")).length;

describe("GameLog", () => {
  it("lists the games, each linking to its page, with title, date, GM, players and rating", async () => {
    mockApi(logApi());
    await renderApp("/game-log");

    const row = (await screen.findByRole("link", { name: /D&D: Шахти/ })) as HTMLAnchorElement;
    expect(row).toHaveAttribute("href", "/game-log/p1");
    expect(row).toHaveTextContent("Марія Майстер");
    expect(row).toHaveTextContent("Гравців: 4");
    expect(row).toHaveTextContent("8.5");
    expect(screen.getByRole("link", { name: /Delta Green: Справа/ })).not.toHaveTextContent(/\d\.\d/); // unrated: no chip
  });

  it("asks for the first 15 games, newest first", async () => {
    const api = mockApi(logApi());
    await renderApp("/game-log");
    await screen.findByRole("link", { name: /D&D: Шахти/ });

    expect(Object.fromEntries(lastQuery(api))).toEqual({ limit: "15", offset: "0", sortBy: "date", sortDir: "desc" });
  });

  it("charts games per month", async () => {
    mockApi(logApi());
    await renderApp("/game-log");
    expect(await screen.findByText("Ігор на місяць")).toBeInTheDocument();
  });

  describe("filtering", () => {
    it("searches by title, either on Apply or on Enter", async () => {
      const user = userEvent.setup();
      const api = mockApi(logApi());
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });

      await user.type(screen.getByLabelText("Пошук за назвою"), "  шахти ");
      await user.click(screen.getByRole("button", { name: "Застосувати" }));
      await waitFor(() => expect(lastQuery(api).get("q")).toBe("шахти")); // trimmed

      await user.clear(screen.getByLabelText("Пошук за назвою"));
      await user.type(screen.getByLabelText("Пошук за назвою"), "дракон{Enter}");
      await waitFor(() => expect(lastQuery(api).get("q")).toBe("дракон"));
    });

    it("filters by GM, system, dates and score range, offering every GM and system", async () => {
      const user = userEvent.setup();
      const api = mockApi(logApi());
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });

      const gmSelect = screen.getByLabelText("Майстер гри");
      expect([...gmSelect.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Усі майстри", "Марія Майстер", "Петро Ведучий"]);
      await user.selectOptions(gmSelect, "222");
      await user.selectOptions(screen.getByLabelText("Система"), SYSTEMS[1].systemId);
      await user.type(screen.getByLabelText("Від"), "2026-08-01");
      await user.type(screen.getByLabelText("До"), "2026-09-30");
      await user.selectOptions(screen.getByLabelText("Оцінка від"), "7");
      await user.selectOptions(screen.getByLabelText("Оцінка до"), "9");
      await user.click(screen.getByRole("button", { name: "Застосувати" }));

      await waitFor(() => expect(lastQuery(api).get("gmUserId")).toBe("222"));
      expect(Object.fromEntries(lastQuery(api))).toMatchObject({
        systemId: SYSTEMS[1].systemId,
        from: "2026-08-01",
        to: "2026-09-30",
        minScore: "7",
        maxScore: "9",
        offset: "0",
      });
    });

    it("does not search until Apply — typing alone sends nothing", async () => {
      const user = userEvent.setup();
      const api = mockApi(logApi());
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });
      const before = gameLogRequests(api);

      await user.type(screen.getByLabelText("Пошук за назвою"), "шахти");

      expect(gameLogRequests(api)).toBe(before);
    });

    it("scores run 1 to 10, and a range that could not match cannot be picked", async () => {
      const user = userEvent.setup();
      mockApi(logApi());
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });

      const min = screen.getByLabelText("Оцінка від");
      expect([...min.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Будь-яка", ...Array.from({ length: 10 }, (_, i) => String(i + 1))]);

      await user.selectOptions(min, "7");
      const maxOptions = [...screen.getByLabelText("Оцінка до").querySelectorAll("option")];
      expect(maxOptions.filter((o) => o.disabled).map((o) => o.textContent)).toEqual(["1", "2", "3", "4", "5", "6"]);
    });

    it("works the other way round too: a top score of 4 rules out a bottom score above it", async () => {
      const user = userEvent.setup();
      mockApi(logApi());
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });

      await user.selectOptions(screen.getByLabelText("Оцінка до"), "4");

      const minOptions = [...screen.getByLabelText("Оцінка від").querySelectorAll("option")];
      expect(minOptions.filter((o) => o.disabled).map((o) => o.textContent)).toEqual(["5", "6", "7", "8", "9", "10"]);
    });

    it("Reset clears every filter and fetches the unfiltered list again", async () => {
      const user = userEvent.setup();
      const api = mockApi(logApi());
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });
      await user.type(screen.getByLabelText("Пошук за назвою"), "шахти");
      await user.selectOptions(screen.getByLabelText("Оцінка від"), "5");
      await user.click(screen.getByRole("button", { name: "Застосувати" }));
      await waitFor(() => expect(lastQuery(api).get("minScore")).toBe("5"));

      await user.click(screen.getByRole("button", { name: "Скинути" }));

      await waitFor(() => expect(lastQuery(api).has("minScore")).toBe(false));
      expect(lastQuery(api).has("q")).toBe(false);
      expect(screen.getByLabelText("Пошук за назвою")).toHaveValue("");
    });
  });

  describe("ordering and paging", () => {
    it("changes the sort order and direction, starting again from the first page", async () => {
      const user = userEvent.setup();
      const api = mockApi(logApi());
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });

      await user.selectOptions(screen.getByLabelText("Сортувати за:"), "score");
      await waitFor(() => expect(lastQuery(api).get("sortBy")).toBe("score"));

      await user.click(screen.getByRole("button", { name: "За спаданням ↓" }));
      await waitFor(() => expect(lastQuery(api).get("sortDir")).toBe("asc"));
      expect(screen.getByRole("button", { name: "За зростанням ↑" })).toBeInTheDocument();
      expect(lastQuery(api).get("offset")).toBe("0");
    });

    it("changes the page size", async () => {
      const user = userEvent.setup();
      const api = mockApi(logApi());
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });

      const size = screen.getByLabelText("Показувати по:");
      expect([...size.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["15", "30", "50", "100"]);
      await user.selectOptions(size, "50");

      await waitFor(() => expect(lastQuery(api).get("limit")).toBe("50"));
    });

    it("loads the next page after the ones shown, instead of replacing them", async () => {
      const user = userEvent.setup();
      const api = mockApi({
        ...logApi(),
        "GET /game-log": ({ url }) =>
          url.searchParams.get("offset") === "0"
            ? { games: GAMES.slice(0, 2), hasMore: true, gamesPerMonth: MONTHS }
            : { games: GAMES.slice(2), hasMore: false, gamesPerMonth: MONTHS },
      });
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Ліс/ });
      expect(screen.queryByRole("link", { name: /D&D: Шахти/ })).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Завантажити ще" }));

      expect(await screen.findByRole("link", { name: /D&D: Шахти/ })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /D&D: Ліс/ })).toBeInTheDocument(); // still there
      expect(lastQuery(api).get("offset")).toBe("2");
      expect(screen.queryByRole("button", { name: "Завантажити ще" })).not.toBeInTheDocument();
    });

    it("offers no 'load more' when everything is already shown", async () => {
      mockApi(logApi({ hasMore: false }));
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });
      expect(screen.queryByRole("button", { name: "Завантажити ще" })).not.toBeInTheDocument();
    });
  });

  describe("when there is nothing to show", () => {
    it("says the log is empty when the club has no games", async () => {
      mockApi(logApi({ games: [] }));
      await renderApp("/game-log");
      expect(await screen.findByText("Поки що немає жодної записаної гри.")).toBeInTheDocument();
    });

    it("says nothing matched when filters hide every game", async () => {
      const user = userEvent.setup();
      mockApi({
        ...logApi(),
        "GET /game-log": ({ url }) =>
          url.searchParams.has("q") ? { games: [], hasMore: false, gamesPerMonth: [] } : { games: GAMES, hasMore: false, gamesPerMonth: MONTHS },
      });
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });

      await user.type(screen.getByLabelText("Пошук за назвою"), "немає такої{Enter}");

      expect(await screen.findByText("За цими умовами ігор не знайдено.")).toBeInTheDocument();
      expect(screen.queryByText("Поки що немає жодної записаної гри.")).not.toBeInTheDocument();
    });

    it("shows the API's error message", async () => {
      mockApi({ ...logApi(), "GET /game-log": () => fail(500, "Internal server error") });
      await renderApp("/game-log");
      expect(await screen.findByText("Internal server error")).toBeInTheDocument();
    });

    it("still lets the filters load if the game masters list fails", async () => {
      mockApi({ ...logApi(), "GET /game-masters": () => fail(500, "down") });
      await renderApp("/game-log");
      await screen.findByRole("link", { name: /D&D: Шахти/ });
      const options = [...screen.getByLabelText("Майстер гри").querySelectorAll("option")];
      expect(options.map((o) => o.textContent)).toEqual(["Усі майстри"]);
    });
  });

  it("sends the visitor's session along, so a member sees real names", async () => {
    const api = mockApi({ ...logApi(), "GET /me": { user: { userId: "4242", firstName: "Олена", lastName: "", roles: ["player"] }, isAdmin: false } });
    localStorage.setItem("ttrpg_session_token", "member-token");
    await renderApp("/game-log");
    await screen.findByRole("link", { name: /D&D: Шахти/ });

    const authorised = api.fetch.mock.calls.filter(([url, init]) => String(url).includes("/game-log") && init?.headers?.Authorization === "Bearer member-token");
    expect(authorised.length).toBeGreaterThan(0);
  });

  it("lays out the filters inside the page's own landmark", async () => {
    mockApi(logApi());
    await renderApp("/game-log");
    const main = await screen.findByRole("main");
    expect(within(main).getByLabelText("Пошук за назвою")).toBeInTheDocument();
  });
});
