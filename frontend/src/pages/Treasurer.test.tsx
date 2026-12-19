import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, fail, mockApi, type Handler, type MockedApi } from "../test/api";
import { loginAs, renderApp } from "../test/render";

const GAME_1 = { pollId: "p1", title: "D&D: Шахти", playedAt: "2026-11-05T17:00:00.000Z" };
const GAME_2 = { pollId: "p2", title: "Delta Green: Справа", playedAt: "2026-11-12T17:00:00.000Z" };

/** What the API says about a month: three people, four places at two games — Petro ran the second one. */
const playersFor = (month: string, monthlyFee = 500) => ({
  month,
  gamesCount: 2,
  monthlyFee,
  players: [
    { telegramUserId: 502, name: "Іван Другий", games: [GAME_1] },
    { telegramUserId: 501, name: "Олена Перша", username: "olena", contact: "+380501112233", games: [GAME_1, GAME_2] },
    { telegramUserId: 503, name: "Петро Третій", contact: "@petro_viber", games: [{ ...GAME_2, asMaster: true }] },
  ],
});

type Routes = Record<string, Handler>;

/** A treasurer who is logged in; the API answers for whatever month is asked. */
function treasurerApi(over: Routes = {}): MockedApi {
  return mockApi({
    ...loginAs({ userId: "700", roles: ["player", "treasurer"] }),
    "GET /treasurer/players": ({ url }) => playersFor(url.searchParams.get("month")!),
    ...over,
  });
}

/** Money and spaces as the page writes them: non-breaking spaces become plain ones. */
const plain = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();
const months = (api: MockedApi) =>
  api.fetch.mock.calls.map(([url]) => new URL(String(url), "http://api.test")).filter((u) => u.pathname === "/treasurer/players").map((u) => u.searchParams.get("month"));
const fee = () => screen.getByLabelText("Внесок за місяць, ₴");
/** Any amount of money on the page: a number and then ₴ (the fee field's own label has the sign alone). */
const amounts = () => screen.queryAllByText(/\d[\s\u00a0]*₴/);

beforeEach(() => {
  // The calendar the page starts from: it is 19 December 2026, so November is the month just ended.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-19T10:00:00.000Z") });
});

describe("Treasurer — who may open it", () => {
  it("sends a visitor who is not logged in to the login page", async () => {
    mockApi({});
    await renderApp("/treasurer");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/login"));
  });

  it("sends an ordinary member and a game master home", async () => {
    for (const roles of [["player"], ["player", "dm"]]) {
      mockApi({ ...loginAs({ userId: "300", roles }) });
      const view = await renderApp("/treasurer");
      await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/));
      expect(screen.queryByRole("heading", { name: "Учасники за місяць" })).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it("opens for the treasurer", async () => {
    treasurerApi();
    await renderApp("/treasurer");
    expect(await screen.findByRole("heading", { level: 1, name: "Учасники за місяць" })).toBeInTheDocument();
  });

  it("opens for an admin", async () => {
    mockApi({ ...loginAs({ userId: "999" }, true), "GET /treasurer/players": ({ url }) => playersFor(url.searchParams.get("month")!) });
    await renderApp("/treasurer");
    expect(await screen.findByRole("heading", { level: 1, name: "Учасники за місяць" })).toBeInTheDocument();
  });

  it("is kept out of search results", async () => {
    treasurerApi();
    await renderApp("/treasurer");
    await screen.findByRole("heading", { level: 1 });
    // The tags are written by an effect that can run just after the heading shows up.
    await waitFor(() => expect(document.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex"));
    expect(document.title).toBe("Учасники за місяць — Dice & Adventures Club");
  });
});

describe("Treasurer — the list", () => {
  it("starts on the month that has just ended", async () => {
    const api = treasurerApi();
    await renderApp("/treasurer");
    expect(await screen.findByText("листопад 2026")).toBeInTheDocument();
    expect(months(api)).toEqual(["2026-11"]);
  });

  it("counts the people and the games, and lists everyone with how many games they played", async () => {
    treasurerApi();
    await renderApp("/treasurer");

    expect(await screen.findByText("3 учасники · 2 гри")).toBeInTheDocument();
    const rows = screen.getAllByRole("listitem").filter((li) => li.querySelector("details"));
    expect(rows.map((r) => within(r).getByText(/^\d+ (гра|гри|ігор)$/).textContent)).toEqual(["1 гра", "2 гри", "1 гра"]);
    expect(rows.map((r) => plain(r.querySelector("p.font-medium")?.textContent ?? null))).toEqual(["Іван Другий", "Олена Перша", "Петро Третій Майстер"]);
  });

  it("gives a way to reach each person: a Telegram link, and what they wrote on their profile", async () => {
    treasurerApi();
    await renderApp("/treasurer");
    const olena = (await screen.findByText("Олена Перша")).closest("li") as HTMLElement;

    const link = within(olena).getByRole("link", { name: "@olena" });
    expect(link).toHaveAttribute("href", "https://t.me/olena");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
    expect(plain(olena.textContent)).toContain("@olena · +380501112233");

    const petro = screen.getByText("Петро Третій").closest("li") as HTMLElement;
    expect(within(petro).queryByRole("link")).not.toBeInTheDocument();
    expect(plain(petro.textContent)).toContain("@petro_viber");
  });

  it("shows which games, with the date as it is in Kyiv", async () => {
    treasurerApi({
      "GET /treasurer/players": {
        month: "2026-11",
        gamesCount: 1,
        // 23:30 UTC on 4 Nov is already 5 Nov in Kyiv, wherever the browser is.
        players: [{ telegramUserId: 501, name: "Олена Перша", games: [{ pollId: "p1", title: "D&D: Шахти", playedAt: "2026-11-04T23:30:00.000Z" }] }],
      },
    });
    await renderApp("/treasurer");
    const olena = (await screen.findByText("Олена Перша")).closest("li") as HTMLElement;

    await userEvent.click(within(olena).getByText("Які ігри"));

    const game = within(olena).getByText("D&D: Шахти").closest("li") as HTMLElement;
    expect(plain(game.textContent)).toMatch(/^5 лист\.?D&D: Шахти$/); // date and title are separate columns
  });

  describe("the games of everyone at once", () => {
    const rows = () => screen.getAllByRole("listitem").filter((li) => li.querySelector("details"));
    const opened = () => rows().map((li) => (li.querySelector("details") as HTMLDetailsElement).open);

    it("starts folded, and one button opens every player's games", async () => {
      treasurerApi();
      const user = userEvent.setup();
      await renderApp("/treasurer");
      await screen.findByText("Олена Перша");
      expect(opened()).toEqual([false, false, false]);

      await user.click(screen.getByRole("button", { name: "Розгорнути всі ігри" }));

      expect(opened()).toEqual([true, true, true]);
      expect(screen.getAllByText("Delta Green: Справа")).toHaveLength(2); // Olena's and Petro's
      expect(screen.getByRole("button", { name: "Згорнути всі ігри" })).toBeInTheDocument();
    });

    it("folds them all again with the same button", async () => {
      treasurerApi();
      const user = userEvent.setup();
      await renderApp("/treasurer");
      await screen.findByText("Олена Перша");
      await user.click(screen.getByRole("button", { name: "Розгорнути всі ігри" }));

      await user.click(screen.getByRole("button", { name: "Згорнути всі ігри" }));

      expect(opened()).toEqual([false, false, false]);
      expect(screen.getByRole("button", { name: "Розгорнути всі ігри" })).toBeInTheDocument();
    });

    it("still lets one player be opened and folded on their own", async () => {
      treasurerApi();
      const user = userEvent.setup();
      await renderApp("/treasurer");
      const olena = (await screen.findByText("Олена Перша")).closest("li") as HTMLElement;

      await user.click(within(olena).getByText("Які ігри"));
      expect(opened()).toEqual([false, true, false]);

      await user.click(within(olena).getByText("Які ігри"));
      expect(opened()).toEqual([false, false, false]);
    });

    it("offers to fold them once the last one has been opened by hand, and to open them while one is still folded", async () => {
      treasurerApi();
      const user = userEvent.setup();
      await renderApp("/treasurer");
      await screen.findByText("Олена Перша");

      for (const summary of screen.getAllByText("Які ігри")) await user.click(summary);
      expect(screen.getByRole("button", { name: "Згорнути всі ігри" })).toBeInTheDocument();

      await user.click(screen.getAllByText("Які ігри")[0]);
      expect(screen.getByRole("button", { name: "Розгорнути всі ігри" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Розгорнути всі ігри" })); // one was folded: opens the rest
      expect(opened()).toEqual([true, true, true]);
    });

    it("starts folded again in another month", async () => {
      treasurerApi();
      const user = userEvent.setup();
      await renderApp("/treasurer");
      await screen.findByText("Олена Перша");
      await user.click(screen.getByRole("button", { name: "Розгорнути всі ігри" }));

      await user.click(screen.getByRole("button", { name: "Попередній місяць" }));
      await screen.findByText(/жовтень 2026/i);
      await screen.findByText("Олена Перша");

      expect(opened()).toEqual([false, false, false]);
      expect(screen.getByRole("button", { name: "Розгорнути всі ігри" })).toBeInTheDocument();
    });

    it("isn't there when nobody played", async () => {
      treasurerApi({ "GET /treasurer/players": { month: "2026-11", gamesCount: 0, monthlyFee: 500, players: [] } });
      await renderApp("/treasurer");
      await screen.findByText("У цьому місяці ще ніхто не грав.");
      expect(screen.queryByRole("button", { name: "Розгорнути всі ігри" })).not.toBeInTheDocument();
    });
  });

  it("names the people on their first game under their own heading, out of the count and the total", async () => {
    const newcomer = { telegramUserId: 509, name: "Анна Нова", username: "anna_new", games: [GAME_2] };
    treasurerApi({ "GET /treasurer/players": { ...playersFor("2026-11"), firstTimers: [newcomer] } });
    await renderApp("/treasurer");

    const heading = await screen.findByRole("heading", { name: "Грали вперше (безкоштовно)" });
    expect(within(heading.parentElement!).getByText("Анна Нова")).toBeInTheDocument();
    expect(within(heading.parentElement!).getByRole("link", { name: "@anna_new" })).toHaveAttribute("href", "https://t.me/anna_new");
    // Three people pay, 3 × 500 = 1 500: the newcomer is in neither number.
    expect(screen.getByText(/3 учасники/)).toBeInTheDocument();
    expect(plain(screen.getByText(/Разом зібрати/).textContent ?? "")).toBe("Разом зібрати: 1 500 ₴");
  });

  it("has no such heading when nobody was left out (and when an older server sends no list at all)", async () => {
    treasurerApi({ "GET /treasurer/players": playersFor("2026-11") }); // no `firstTimers` in it, as an older server answers
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    expect(screen.queryByRole("heading", { name: "Грали вперше (безкоштовно)" })).not.toBeInTheDocument();
  });

  it("explains that the first game is free, and says nobody pays when only newcomers played", async () => {
    treasurerApi({ "GET /treasurer/players": { month: "2026-11", gamesCount: 2, monthlyFee: 500, players: [] } });
    await renderApp("/treasurer");

    expect(await screen.findByText(/лише новачки на першій грі, а вона безкоштовна/)).toBeInTheDocument();
    expect(screen.queryByText("У цьому місяці ще ніхто не грав.")).not.toBeInTheDocument();
    expect(screen.getByText(/Перша гра людини в клубі безкоштовна/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Скопіювати список" })).not.toBeInTheDocument();
  });

  it("says when nobody played, and has nothing to copy then", async () => {
    treasurerApi({ "GET /treasurer/players": { month: "2026-11", gamesCount: 0, monthlyFee: 500, players: [] } });
    await renderApp("/treasurer");
    expect(await screen.findByText("У цьому місяці ще ніхто не грав.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Скопіювати список" })).not.toBeInTheDocument();
  });

  it("shows the reason when the list can't be loaded", async () => {
    treasurerApi({ "GET /treasurer/players": () => fail(500, "Database is down") });
    await renderApp("/treasurer");
    expect(await screen.findByText("Database is down")).toBeInTheDocument();
  });
});

describe("Treasurer — choosing the month", () => {
  it("goes back and forth one month at a time, asking the API for each", async () => {
    const api = treasurerApi();
    await renderApp("/treasurer");
    await screen.findByText("листопад 2026");

    await userEvent.click(screen.getByRole("button", { name: "Попередній місяць" }));
    expect(await screen.findByText("жовтень 2026")).toBeInTheDocument();
    await waitFor(() => expect(months(api)).toEqual(["2026-11", "2026-10"]));

    await userEvent.click(screen.getByRole("button", { name: "Наступний місяць" }));
    await userEvent.click(screen.getByRole("button", { name: "Наступний місяць" }));
    expect(await screen.findByText("грудень 2026")).toBeInTheDocument();
    expect(months(api)).toContain("2026-12");
  });

  it("can't go past the current month", async () => {
    treasurerApi();
    await renderApp("/treasurer");
    await screen.findByText("листопад 2026");
    const next = screen.getByRole("button", { name: "Наступний місяць" });

    expect(next).toBeEnabled();
    await userEvent.click(next);
    expect(await screen.findByText("грудень 2026")).toBeInTheDocument();
    expect(next).toBeDisabled();
  });

  it("can go back across a year, to any month", async () => {
    const api = treasurerApi();
    await renderApp("/treasurer");
    await screen.findByText("листопад 2026");

    for (let i = 0; i < 11; i++) await userEvent.click(screen.getByRole("button", { name: "Попередній місяць" }));

    expect(await screen.findByText("грудень 2025")).toBeInTheDocument();
    await waitFor(() => expect(months(api)).toContain("2025-12"));
  });

  it("doesn't leave the old month's people under the new month's name while it loads", async () => {
    const october = deferred<object>();
    treasurerApi({ "GET /treasurer/players": ({ url }) => (url.searchParams.get("month") === "2026-10" ? october.promise : playersFor("2026-11")) });
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await userEvent.click(screen.getByRole("button", { name: "Попередній місяць" }));

    expect(screen.getByText("жовтень 2026")).toBeInTheDocument();
    expect(screen.queryByText("Олена Перша")).not.toBeInTheDocument();
    expect(screen.getByText("Завантаження…")).toBeInTheDocument();

    october.resolve({ month: "2026-10", gamesCount: 1, monthlyFee: 500, players: [{ telegramUserId: 9, name: "Жовтнева Людина", games: [GAME_1] }] });
    expect(await screen.findByText("Жовтнева Людина")).toBeInTheDocument();
  });

  it("ignores a slow answer for a month the treasurer has already left", async () => {
    const october = deferred<object>();
    treasurerApi({ "GET /treasurer/players": ({ url }) => (url.searchParams.get("month") === "2026-10" ? october.promise : playersFor("2026-11")) });
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await userEvent.click(screen.getByRole("button", { name: "Попередній місяць" }));
    await userEvent.click(screen.getByRole("button", { name: "Наступний місяць" }));
    october.resolve({ month: "2026-10", gamesCount: 1, monthlyFee: 500, players: [{ telegramUserId: 9, name: "Жовтнева Людина", games: [GAME_1] }] });

    expect(await screen.findByText("Олена Перша")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Жовтнева Людина")).not.toBeInTheDocument());
    expect(screen.getByText("листопад 2026")).toBeInTheDocument();
  });
});

describe("Treasurer — the sum", () => {
  const row = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

  it("starts from the club's usual 500 a month", async () => {
    treasurerApi();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    expect(fee()).toHaveValue("500");
  });

  it("asks everyone who played for the same amount, however many games that was", async () => {
    treasurerApi();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    expect(plain(row("Іван Другий").textContent)).toContain("1 гра500 ₴"); // one game
    expect(plain(row("Олена Перша").textContent)).toContain("2 гри500 ₴"); // two games, same money
    expect(plain(row("Петро Третій").textContent)).toContain("1 гра500 ₴");
    expect(plain(screen.getByText(/Разом зібрати/).textContent)).toBe("Разом зібрати: 1 500 ₴"); // three people, not four seats
  });

  it("recalculates when the fee changes", async () => {
    treasurerApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.clear(fee());
    await user.type(fee(), "600");

    expect(plain(row("Олена Перша").textContent)).toContain("600 ₴");
    expect(plain(screen.getByText(/Разом зібрати/).textContent)).toBe("Разом зібрати: 1 800 ₴");
  });

  it("takes a comma as the decimal sign, and doesn't show floating-point dust", async () => {
    treasurerApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.clear(fee());
    await user.type(fee(), "33,33");

    expect(plain(row("Олена Перша").textContent)).toContain("33,33 ₴");
    expect(plain(screen.getByText(/Разом зібрати/).textContent)).toBe("Разом зібрати: 99,99 ₴"); // 3 × 33,33
  });

  it("shows no money when the field is empty", async () => {
    treasurerApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.clear(fee());

    expect(amounts()).toHaveLength(0);
    expect(screen.queryByText(/Разом зібрати/)).not.toBeInTheDocument();
  });

  it.each(["abc", "-50", "1e", "  "])("shows no money for a fee that isn't one (%j)", async (typed) => {
    treasurerApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.clear(fee());
    await user.type(fee(), typed);

    expect(amounts()).toHaveLength(0);
    expect(screen.queryByText(/Разом зібрати/)).not.toBeInTheDocument();
  });

  it("shows no total for a month nobody played in", async () => {
    treasurerApi({ "GET /treasurer/players": { month: "2026-11", gamesCount: 0, monthlyFee: 500, players: [] } });
    await renderApp("/treasurer");
    await screen.findByText("У цьому місяці ще ніхто не грав.");
    expect(screen.queryByText(/Разом зібрати/)).not.toBeInTheDocument();
  });
});

describe("Treasurer — the fee lives on the server", () => {
  const saveButton = () => screen.queryByRole("button", { name: "Зберегти" });
  /** The club's fee as the API keeps it; a PATCH changes it, as the real one does. */
  function feeApi(initial = 500, over: Routes = {}) {
    let stored = initial;
    return treasurerApi({
      "GET /treasurer/players": ({ url }) => playersFor(url.searchParams.get("month")!, stored),
      "PATCH /treasurer/settings": ({ body }) => {
        stored = Math.round(body.monthlyFee * 100) / 100;
        return { monthlyFee: stored };
      },
      ...over,
    });
  }
  const savesOf = (api: MockedApi) => api.fetch.mock.calls.filter(([, init]) => init?.method === "PATCH");

  it("starts from the fee the club has saved, whatever it is", async () => {
    feeApi(650);
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    expect(fee()).toHaveValue("650");
    expect(plain(screen.getByText(/Разом зібрати/).textContent)).toBe("Разом зібрати: 1 950 ₴");
  });

  it("offers no 'save' while the field shows what is saved", async () => {
    feeApi();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    expect(saveButton()).not.toBeInTheDocument();
  });

  it("offers to save a changed fee, and sums with it straight away without saving it", async () => {
    const api = feeApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.clear(fee());
    await user.type(fee(), "700");

    expect(saveButton()).toBeInTheDocument();
    expect(plain(screen.getByText(/Разом зібрати/).textContent)).toBe("Разом зібрати: 2 100 ₴");
    expect(savesOf(api)).toHaveLength(0);
  });

  it("saves the typed fee as a number, with the treasurer's session", async () => {
    const api = feeApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.clear(fee());
    await user.type(fee(), "700");

    await user.click(saveButton()!);

    expect(await screen.findByText("Збережено")).toBeInTheDocument();
    expect(savesOf(api)).toHaveLength(1);
    const [, init] = savesOf(api)[0];
    expect(JSON.parse(String(init?.body))).toEqual({ monthlyFee: 700 });
    expect(new Headers(init?.headers).get("authorization")).toMatch(/^Bearer /);
    expect(saveButton()).not.toBeInTheDocument(); // nothing left to save
    expect(fee()).toHaveValue("700");
  });

  it("takes a comma as the decimal sign when saving", async () => {
    const api = feeApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.clear(fee());
    await user.type(fee(), "99,5");
    await user.click(saveButton()!);
    await screen.findByText("Збережено");
    expect(JSON.parse(String(savesOf(api)[0][1]?.body))).toEqual({ monthlyFee: 99.5 });
  });

  it("shows what the server kept, when it rounds the fee to the kopiyka", async () => {
    feeApi(500, { "PATCH /treasurer/settings": { monthlyFee: 100 } });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.clear(fee());
    await user.type(fee(), "99.999");
    await user.click(saveButton()!);
    await screen.findByText("Збережено");
    expect(fee()).toHaveValue("100");
  });

  it.each(["", "abc", "0", "-50", "1e", "  "])("does not offer to save a fee that isn't one (%j)", async (typed) => {
    feeApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.clear(fee());
    if (typed) await user.type(fee(), typed);
    expect(saveButton()).not.toBeInTheDocument();
  });

  it("is not saved twice by a quick double click", async () => {
    const held = deferred<object>();
    const api = feeApi(500, { "PATCH /treasurer/settings": () => held.promise });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.clear(fee());
    await user.type(fee(), "700");

    await user.click(saveButton()!);
    expect(await screen.findByText("Зберігаю…")).toBeInTheDocument();
    expect(saveButton()).not.toBeInTheDocument(); // can't be pressed again while it is on its way
    held.resolve({ monthlyFee: 700 });

    await screen.findByText("Збережено");
    expect(savesOf(api)).toHaveLength(1);
  });

  it("says so when saving fails, and keeps what was typed to try again", async () => {
    feeApi(500, { "PATCH /treasurer/settings": () => fail(500, "Could not save") });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.clear(fee());
    await user.type(fee(), "700");

    await user.click(saveButton()!);

    expect(await screen.findByText("Could not save")).toBeInTheDocument();
    expect(fee()).toHaveValue("700");
    expect(saveButton()).toBeInTheDocument();
  });

  it("keeps a typed fee when the treasurer moves to another month", async () => {
    feeApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.clear(fee());
    await user.type(fee(), "700");

    await user.click(screen.getByRole("button", { name: "Попередній місяць" }));
    await screen.findByText("жовтень 2026");
    await screen.findByText("Олена Перша");

    expect(fee()).toHaveValue("700");
    expect(saveButton()).toBeInTheDocument();
  });

  it("keeps nothing about the fee in the browser — the server has it", async () => {
    feeApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.clear(fee());
    await user.type(fee(), "700");
    expect(window.localStorage.getItem("ttrpg_treasurer_monthly_fee")).toBeNull();
  });
});

describe("Treasurer — sending the list to myself in Telegram", () => {
  // The bot's name comes from the build's environment, which a developer's machine has and CI does not: say it here.
  beforeEach(() => vi.stubEnv("VITE_TELEGRAM_BOT_USERNAME", "club_test_bot"));
  afterEach(() => vi.unstubAllEnvs());
  const send = () => screen.getByRole("button", { name: "Надіслати мені в Telegram" });
  const postsOf = (api: MockedApi) => api.fetch.mock.calls.filter(([url, init]) => init?.method === "POST" && String(url).includes("/treasurer/report/send-to-me"));

  it("asks for the month on screen, and says it went", async () => {
    const api = treasurerApi({ "POST /treasurer/report/send-to-me": { delivered: true } });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.click(send());

    expect(await screen.findByText(/Надіслано\. Список прийшов вам у Telegram/)).toBeInTheDocument();
    expect(postsOf(api)).toHaveLength(1);
    expect(JSON.parse(String(postsOf(api)[0][1]?.body))).toEqual({ month: "2026-11" });
    expect(new Headers(postsOf(api)[0][1]?.headers).get("authorization")).toMatch(/^Bearer /);
  });

  it("sends the month the treasurer has gone back to", async () => {
    const api = treasurerApi({ "POST /treasurer/report/send-to-me": { delivered: true } });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.click(screen.getByRole("button", { name: "Попередній місяць" }));
    await screen.findByText("жовтень 2026");
    await screen.findByText("Олена Перша");

    await user.click(send());

    await screen.findByText(/Надіслано\./);
    expect(JSON.parse(String(postsOf(api)[0][1]?.body))).toEqual({ month: "2026-10" });
  });

  it("tells a treasurer the bot can't reach to press Start, with a link to the bot", async () => {
    treasurerApi({ "POST /treasurer/report/send-to-me": { delivered: false } });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.click(send());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Бот не може вам написати: відкрийте бота й натисніть Start");
    expect(within(alert).getByRole("link", { name: "Відкрити бота" })).toHaveAttribute("href", "https://t.me/club_test_bot");
    expect(screen.queryByText(/Надіслано\./)).not.toBeInTheDocument();
  });

  it("says so when Telegram did not answer", async () => {
    treasurerApi({ "POST /treasurer/report/send-to-me": () => fail(502, "Telegram: Internal Server Error") });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.click(send());

    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося надіслати");
  });

  it("can't be pressed again while it is on its way", async () => {
    const held = deferred<object>();
    const api = treasurerApi({ "POST /treasurer/report/send-to-me": () => held.promise });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.click(send());
    const busy = await screen.findByRole("button", { name: "Надсилаю…" });
    expect(busy).toBeDisabled();
    await user.click(busy);
    held.resolve({ delivered: true });

    await screen.findByText(/Надіслано\./);
    expect(postsOf(api)).toHaveLength(1);
    expect(send()).toBeEnabled(); // and can be sent again afterwards
  });

  it("forgets the last answer when the month changes", async () => {
    treasurerApi({ "POST /treasurer/report/send-to-me": { delivered: true } });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.click(send());
    await screen.findByText(/Надіслано\./);

    await user.click(screen.getByRole("button", { name: "Попередній місяць" }));
    await screen.findByText("жовтень 2026");

    expect(screen.queryByText(/Надіслано\./)).not.toBeInTheDocument();
  });

  it("is not offered for a month nobody played in, like the copy button", async () => {
    treasurerApi({ "GET /treasurer/players": { month: "2026-11", gamesCount: 0, monthlyFee: 500, players: [] } });
    await renderApp("/treasurer");
    await screen.findByText("У цьому місяці ще ніхто не грав.");
    expect(screen.queryByRole("button", { name: "Надіслати мені в Telegram" })).not.toBeInTheDocument();
  });

  it("explains that the bot also writes by itself on the 1st, and links to it", async () => {
    treasurerApi();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    const note = screen.getByText(/Першого числа вранці бот сам надсилає список/);
    expect(note).toHaveTextContent("кожному, хто має роль скарбника");
    expect(within(note).getByRole("link", { name: "Відкрити бота" })).toHaveAttribute("href", "https://t.me/club_test_bot");
  });

  it("links to no bot at all when the build has none configured, rather than to a made-up address", async () => {
    vi.stubEnv("VITE_TELEGRAM_BOT_USERNAME", "");
    treasurerApi({ "POST /treasurer/report/send-to-me": { delivered: false } });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.click(send());

    expect(await screen.findByRole("alert")).toHaveTextContent("Бот не може вам написати");
    expect(screen.queryByRole("link", { name: "Відкрити бота" })).not.toBeInTheDocument();
    expect(document.querySelector('a[href*="t.me/undefined"], a[href="https://t.me/"]')).toBeNull();
  });
});

describe("Treasurer — copying the list", () => {
  it("copies names, games and, with a fee, the amounts and the total", async () => {
    treasurerApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    await user.click(screen.getByRole("button", { name: "Скопіювати список" }));

    expect(plain((await navigator.clipboard.readText()).replace(/\n/g, "|"))).toBe(
      "Учасники за листопад 2026: 3 учасники, 2 гри|Іван Другий — 1 гра — 500 ₴|Олена Перша @olena — 2 гри — 500 ₴|Петро Третій — 1 гра — 500 ₴|Разом: 1 500 ₴"
    );
    expect(await screen.findByRole("button", { name: "Скопійовано" })).toBeInTheDocument();
  });

  it("copies just names and game counts when the fee is cleared", async () => {
    treasurerApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.clear(fee());

    await user.click(screen.getByRole("button", { name: "Скопіювати список" }));

    expect((await navigator.clipboard.readText()).split("\n")).toEqual([
      "Учасники за листопад 2026: 3 учасники, 2 гри",
      "Іван Другий — 1 гра",
      "Олена Перша @olena — 2 гри",
      "Петро Третій — 1 гра",
    ]);
  });

  it("says so when the browser refuses to copy", async () => {
    treasurerApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));

    await user.click(screen.getByRole("button", { name: "Скопіювати список" }));

    expect(await screen.findByText("Щось пішло не так")).toBeInTheDocument();
  });
});

describe("Treasurer — game masters", () => {
  const row = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

  it("marks the people who ran a game, and only them", async () => {
    treasurerApi();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    expect(within(row("Петро Третій")).getByText("Майстер")).toBeInTheDocument();
    expect(within(row("Олена Перша")).queryByText("Майстер")).not.toBeInTheDocument();
    expect(within(row("Іван Другий")).queryByText("Майстер")).not.toBeInTheDocument();
    expect(screen.getAllByText("Майстер")).toHaveLength(1);
  });

  it("says in the list of games which one the master ran", async () => {
    treasurerApi({
      "GET /treasurer/players": {
        month: "2026-11",
        gamesCount: 2,
        players: [
          {
            telegramUserId: 503,
            name: "Петро Третій",
            games: [GAME_1, { ...GAME_2, asMaster: true }], // played in one, ran the other
          },
        ],
      },
    });
    const user = userEvent.setup();
    await renderApp("/treasurer");
    const petro = (await screen.findByText("Петро Третій")).closest("li") as HTMLElement;
    // He played in one game and ran the other: still a master this month.
    expect(within(petro).getByText("Майстер")).toBeInTheDocument();
    await user.click(within(petro).getByText("Які ігри"));

    const played = within(petro).getByText("D&D: Шахти").closest("li") as HTMLElement;
    const ran = within(petro).getByText("Delta Green: Справа").closest("li") as HTMLElement;
    expect(plain(played.textContent)).not.toContain("як майстер");
    expect(plain(ran.textContent)).toContain("як майстер");
  });

  it("asks a master for the same fee as everyone else — a person counts once, whatever they did", async () => {
    treasurerApi();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");

    expect(plain(within(row("Петро Третій")).getByText(/\d[\s\u00a0]*₴/).textContent)).toBe("500 ₴");
    expect(plain(screen.getByText(/Разом зібрати/).textContent)).toBe("Разом зібрати: 1 500 ₴"); // three people
  });

  it("keeps the copied list to names, tags, games and money — a master is just another line", async () => {
    treasurerApi();
    const user = userEvent.setup();
    await renderApp("/treasurer");
    await screen.findByText("Олена Перша");
    await user.click(screen.getByRole("button", { name: "Скопіювати список" }));
    const text = plain((await navigator.clipboard.readText()).replace(/\n/g, "|"));
    expect(text).toContain("|Петро Третій — 1 гра — 500 ₴|");
    expect(text).not.toMatch(/майстер/i);
  });
});

describe("Treasurer — the menu link", () => {
  const menuLinks = () => screen.queryAllByRole("link", { name: "Скарбник" });

  it("is there for the treasurer and for an admin", async () => {
    treasurerApi({ "GET /game-log": { games: [], hasMore: false } });
    await renderApp("/about");
    await waitFor(() => expect(menuLinks().length).toBeGreaterThan(0));
    expect(menuLinks()[0]).toHaveAttribute("href", "/treasurer");
  });

  it("is there for an admin", async () => {
    mockApi({ ...loginAs({ userId: "999" }, true) });
    await renderApp("/about");
    await waitFor(() => expect(menuLinks().length).toBeGreaterThan(0));
  });

  it("is not there for anyone else", async () => {
    for (const roles of [["player"], ["player", "dm"]]) {
      mockApi({ ...loginAs({ userId: "300", roles }) });
      const view = await renderApp("/about");
      await screen.findAllByRole("link", { name: "Профіль" });
      expect(menuLinks()).toHaveLength(0);
      view.unmount();
    }
  });

  it("is not there for a visitor who is not logged in", async () => {
    mockApi({});
    await renderApp("/about");
    await screen.findAllByRole("link", { name: "Увійти" });
    expect(menuLinks()).toHaveLength(0);
  });
});
