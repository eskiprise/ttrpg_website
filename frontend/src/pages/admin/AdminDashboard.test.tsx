import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, fail, mockApi, type Handler, type MockedApi } from "../../test/api";
import { game } from "../../test/fixtures";
import { renderApp } from "../../test/render";

// The uploads go through canvas and presigned S3 URLs, which jsdom has neither of: what matters
// here is what the dashboard does with the URL they hand back.
const uploads = vi.hoisted(() => ({ uploadGameSystemCover: vi.fn(), uploadMediaFile: vi.fn() }));
vi.mock("../../lib/uploads", async (importOriginal) => ({ ...(await importOriginal<object>()), ...uploads }));

type Routes = Record<string, Handler>;

const ME = { userId: "999", firstName: "Адмін", lastName: "", roles: ["player"] };

/** An admin who is logged in, and an API that has nothing on any list unless a test says so. */
function adminApi(over: Routes = {}): MockedApi {
  localStorage.setItem("ttrpg_session_token", "test-token");
  return mockApi({
    "GET /me": { user: ME, isAdmin: true, settings: { anonymizeLoggedOutView: true } },
    "GET /admin/signup-requests": { requests: [] },
    "GET /admin/users": { users: [] },
    "GET /game-systems": { systems: [], unmatched: [] },
    "GET /media": { items: [] },
    "GET /game-log": { games: [], hasMore: false },
    ...over,
  });
}

/** Mocked calls, "METHOD /path" → how many times it was sent. */
const sent = (api: MockedApi, line: string) => api.requests().filter((r) => r === line).length;
/** The body of the one request sent to `line`. */
function bodyOf(api: MockedApi, line: string) {
  const [method, path] = line.split(" ");
  const calls = api.fetch.mock.calls.filter(([url, init]) => new URL(String(url), "http://api.test").pathname === path && (init?.method ?? "GET") === method);
  expect(calls).toHaveLength(1);
  return JSON.parse(String(calls[0][1]?.body));
}
/** The query string of the last request to `path`. */
function queryOf(api: MockedApi, path: string) {
  const urls = api.fetch.mock.calls.map(([url]) => new URL(String(url), "http://api.test")).filter((u) => u.pathname === path);
  return Object.fromEntries(urls[urls.length - 1].searchParams);
}

/** The card with this heading — each admin section is one. */
async function section(title: string) {
  const heading = await screen.findByRole("heading", { level: 2, name: title });
  return within(heading.parentElement as HTMLElement);
}
/** Unfolds a collapsed list — it exists once the card's data has arrived. */
const open = async (card: ReturnType<typeof within>, summary: RegExp) => userEvent.click(await card.findByText(summary));

beforeEach(() => {
  uploads.uploadGameSystemCover.mockReset();
  uploads.uploadMediaFile.mockReset();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

describe("AdminDashboard — signup requests", () => {
  const REQUESTS = {
    requests: [
      { requestId: "r1", firstName: "Олена", lastName: "Коваль", telegramOrViberContact: "@olena", phone: "+380501112233", status: "pending", createdAt: "2026-09-01T10:00:00.000Z" },
      { requestId: "r2", firstName: "Петро", telegramOrViberContact: "@petro", status: "pending", createdAt: "2026-09-02T10:00:00.000Z" },
    ],
  };

  it("lists who asked to join, with every way to reach them", async () => {
    adminApi({ "GET /admin/signup-requests": REQUESTS });
    await renderApp("/admin");

    const card = await section("Заявки на реєстрацію");
    expect(await card.findByText("Олена Коваль")).toBeInTheDocument();
    expect(card.getByText("@olena · +380501112233")).toBeInTheDocument();
    // No surname: no stray space or "undefined".
    expect(card.getByText("Петро")).toBeInTheDocument();
    expect(card.getByText("@petro")).toBeInTheDocument();
  });

  it("says so when nobody is waiting", async () => {
    adminApi();
    await renderApp("/admin");
    expect(await screen.findByText("Немає заявок на розгляді.")).toBeInTheDocument();
  });

  it("marks a request as handled and drops it from the list", async () => {
    let handled = false;
    const api = adminApi({
      "GET /admin/signup-requests": () => ({ requests: handled ? [REQUESTS.requests[1]] : REQUESTS.requests }),
      "POST /admin/signup-requests/r1/acknowledge": () => {
        handled = true;
        return {};
      },
    });
    await renderApp("/admin");
    const card = await section("Заявки на реєстрацію");
    await card.findByText("Олена Коваль");

    await userEvent.click(card.getAllByRole("button", { name: "Опрацьовано" })[0]);

    await waitFor(() => expect(card.queryByText("Олена Коваль")).not.toBeInTheDocument());
    expect(card.getByText("Петро")).toBeInTheDocument();
    expect(sent(api, "POST /admin/signup-requests/r1/acknowledge")).toBe(1);
  });

  it("stays quiet when another admin got there first (409) and just refreshes the list", async () => {
    let handled = false;
    adminApi({
      "GET /admin/signup-requests": () => ({ requests: handled ? [] : [REQUESTS.requests[0]] }),
      "POST /admin/signup-requests/r1/acknowledge": () => {
        handled = true;
        return fail(409, "Already handled");
      },
    });
    await renderApp("/admin");
    const card = await section("Заявки на реєстрацію");

    await userEvent.click(await card.findByRole("button", { name: "Опрацьовано" }));

    expect(await card.findByText("Немає заявок на розгляді.")).toBeInTheDocument();
    expect(screen.queryByText("Already handled")).not.toBeInTheDocument();
  });

  it("shows any other failure", async () => {
    adminApi({
      "GET /admin/signup-requests": { requests: [REQUESTS.requests[0]] },
      "POST /admin/signup-requests/r1/acknowledge": () => fail(500, "Database is down"),
    });
    await renderApp("/admin");
    const card = await section("Заявки на реєстрацію");

    await userEvent.click(await card.findByRole("button", { name: "Опрацьовано" }));

    expect(await card.findByText("Database is down")).toBeInTheDocument();
  });
});

describe("AdminDashboard — anonymize switch", () => {
  const LABEL = "Замінювати імена гравців на псевдоніми для неавторизованих відвідувачів";

  it("shows what is set now: on", async () => {
    adminApi();
    await renderApp("/admin");
    await waitFor(() => expect(screen.getByLabelText(LABEL)).toBeEnabled());
    expect(screen.getByLabelText(LABEL)).toBeChecked();
  });

  it("shows what is set now: off — not a guess that it is on", async () => {
    adminApi({ "GET /me": { user: ME, isAdmin: true, settings: { anonymizeLoggedOutView: false } } });
    await renderApp("/admin");
    await waitFor(() => expect(screen.getByLabelText(LABEL)).toBeEnabled());
    expect(screen.getByLabelText(LABEL)).not.toBeChecked();
  });

  it("can't be flipped until the current setting is known", async () => {
    const settingsLoaded = deferred<object>();
    let calls = 0;
    adminApi({
      // The first /me is the login check; the second is the switch asking for the setting.
      "GET /me": () => (++calls === 1 ? { user: ME, isAdmin: true } : settingsLoaded.promise),
    });
    await renderApp("/admin");

    const checkbox = await screen.findByLabelText(LABEL);
    expect(checkbox).toBeDisabled();

    settingsLoaded.resolve({ user: ME, isAdmin: true, settings: { anonymizeLoggedOutView: false } });
    await waitFor(() => expect(checkbox).toBeEnabled());
    expect(checkbox).not.toBeChecked();
  });

  it("turns the setting off, and back on", async () => {
    const api = adminApi({ "PATCH /admin/settings/anonymize-toggle": {} });
    await renderApp("/admin");
    const checkbox = await screen.findByLabelText(LABEL);
    await waitFor(() => expect(checkbox).toBeEnabled());

    await userEvent.click(checkbox);
    await waitFor(() => expect(checkbox).not.toBeChecked());
    expect(JSON.parse(String(api.fetch.mock.calls.find(([, i]) => i?.method === "PATCH")?.[1]?.body))).toEqual({ anonymizeLoggedOutView: false });

    await userEvent.click(checkbox);
    await waitFor(() => expect(checkbox).toBeChecked());
    expect(api.fetch.mock.calls.filter(([, i]) => i?.method === "PATCH")).toHaveLength(2);
  });

  it("keeps showing the old value when saving fails, and says why", async () => {
    adminApi({ "PATCH /admin/settings/anonymize-toggle": () => fail(500, "Could not save") });
    await renderApp("/admin");
    const checkbox = await screen.findByLabelText(LABEL);
    await waitFor(() => expect(checkbox).toBeEnabled());

    await userEvent.click(checkbox);

    expect(await screen.findByText("Could not save")).toBeInTheDocument();
    expect(checkbox).toBeChecked();
  });

  it("says so when the setting can't be loaded", async () => {
    let calls = 0;
    adminApi({ "GET /me": () => (++calls === 1 ? { user: ME, isAdmin: true } : fail(500, "Settings unavailable")) });
    await renderApp("/admin");
    expect(await screen.findByText("Settings unavailable")).toBeInTheDocument();
    expect(screen.getByLabelText(LABEL)).toBeDisabled();
  });
});

describe("AdminDashboard — members", () => {
  const MEMBERS = [
    { userId: "111", firstName: "Марія", lastName: "Майстер", telegramOrViberContact: "@maria", roles: ["player", "dm"] },
    { userId: "222", firstName: "Іван", lastName: "Гравець", telegramOrViberContact: "@ivan", roles: ["player"] },
  ];

  it("lists members with their contact and whether they are a game master", async () => {
    adminApi({ "GET /admin/users": { users: MEMBERS } });
    await renderApp("/admin");

    const card = await section("Учасники");
    expect(await card.findByText("Марія Майстер")).toBeInTheDocument();
    expect(card.getByText("@ivan")).toBeInTheDocument();
    const [maria, ivan] = card.getAllByLabelText("Майстер гри");
    expect(maria).toBeChecked();
    expect(ivan).not.toBeChecked();
  });

  it("makes someone a game master: their other roles stay", async () => {
    const api = adminApi({ "GET /admin/users": { users: MEMBERS }, "PATCH /admin/users/222/roles": {} });
    await renderApp("/admin");
    const card = await section("Учасники");

    await userEvent.click((await card.findAllByLabelText("Майстер гри"))[1]);

    await waitFor(() => expect(sent(api, "PATCH /admin/users/222/roles")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/users/222/roles")).toEqual({ roles: ["player", "dm"] });
  });

  it("takes the game master role away without touching the others", async () => {
    const api = adminApi({ "GET /admin/users": { users: MEMBERS }, "PATCH /admin/users/111/roles": {} });
    await renderApp("/admin");
    const card = await section("Учасники");

    await userEvent.click((await card.findAllByLabelText("Майстер гри"))[0]);

    await waitFor(() => expect(sent(api, "PATCH /admin/users/111/roles")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/users/111/roles")).toEqual({ roles: ["player"] });
  });

  it("reloads the list after a change, and shows an error if it fails", async () => {
    const api = adminApi({ "GET /admin/users": { users: MEMBERS }, "PATCH /admin/users/222/roles": () => fail(409, "Changed meanwhile") });
    await renderApp("/admin");
    const card = await section("Учасники");

    await userEvent.click((await card.findAllByLabelText("Майстер гри"))[1]);

    expect(await card.findByText("Changed meanwhile")).toBeInTheDocument();
    expect(card.getAllByLabelText("Майстер гри")[1]).not.toBeChecked();
    // A failed change doesn't refetch: nothing changed.
    expect(sent(api, "GET /admin/users")).toBe(2); // the members card and the games card each load it once
  });

  it("shows who is the treasurer, separately from who is a game master", async () => {
    adminApi({ "GET /admin/users": { users: [{ ...MEMBERS[0], roles: ["player", "treasurer"] }, MEMBERS[1]] } });
    await renderApp("/admin");
    const card = await section("Учасники");

    const [mariaDm, ivanDm] = await card.findAllByLabelText("Майстер гри");
    const [mariaTreasurer, ivanTreasurer] = card.getAllByLabelText("Скарбник");
    expect([mariaDm, ivanDm].map((c) => (c as HTMLInputElement).checked)).toEqual([false, false]);
    expect([mariaTreasurer, ivanTreasurer].map((c) => (c as HTMLInputElement).checked)).toEqual([true, false]);
  });

  it("makes someone the treasurer: their other roles stay", async () => {
    const api = adminApi({ "GET /admin/users": { users: MEMBERS }, "PATCH /admin/users/111/roles": {} });
    await renderApp("/admin");
    const card = await section("Учасники");

    await userEvent.click((await card.findAllByLabelText("Скарбник"))[0]); // Марія is a player and a game master

    await waitFor(() => expect(sent(api, "PATCH /admin/users/111/roles")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/users/111/roles")).toEqual({ roles: ["player", "dm", "treasurer"] });
  });

  it("takes the treasurer role away and nothing else", async () => {
    const api = adminApi({
      "GET /admin/users": { users: [{ ...MEMBERS[0], roles: ["player", "dm", "treasurer"] }] },
      "PATCH /admin/users/111/roles": {},
    });
    await renderApp("/admin");
    const card = await section("Учасники");

    await userEvent.click((await card.findAllByLabelText("Скарбник"))[0]);

    await waitFor(() => expect(sent(api, "PATCH /admin/users/111/roles")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/users/111/roles")).toEqual({ roles: ["player", "dm"] });
  });
});

describe("AdminDashboard — add a game system", () => {
  const nameField = () => screen.getByPlaceholderText("Назва (напр. D&D 5e)");
  const addButton = () => screen.getByRole("button", { name: "Додати систему" });

  it("can't be sent without a name", async () => {
    adminApi();
    await renderApp("/admin");
    await screen.findByRole("heading", { name: "Додати систему гри" });
    expect(addButton()).toBeDisabled();

    await userEvent.type(nameField(), "   ");
    expect(addButton()).toBeDisabled();

    await userEvent.type(nameField(), "Cairn");
    expect(addButton()).toBeEnabled();
  });

  it("sends the system, splits the synonyms, clears the form and refreshes the list", async () => {
    const api = adminApi({ "POST /admin/game-systems": {} });
    await renderApp("/admin");
    await screen.findByRole("heading", { name: "Додати систему гри" });

    await userEvent.type(nameField(), "Cairn");
    await userEvent.type(screen.getByPlaceholderText("Опис"), "Мінімалістична гра");
    await userEvent.type(screen.getByPlaceholderText("Синоніми через кому, напр. Каїрн, Cairn RPG"), "Каїрн, Cairn RPG ,, ");
    await userEvent.click(addButton());

    await waitFor(() => expect(nameField()).toHaveValue(""));
    expect(bodyOf(api, "POST /admin/game-systems")).toEqual({ name: "Cairn", description: "Мінімалістична гра", aliases: ["Каїрн", "Cairn RPG"] });
    expect(screen.getByPlaceholderText("Опис")).toHaveValue("");
    expect(screen.getByPlaceholderText("Синоніми через кому, напр. Каїрн, Cairn RPG")).toHaveValue("");
    expect(sent(api, "GET /game-systems")).toBe(2);
  });

  it("uploads the cover first and saves the system with the address it got", async () => {
    uploads.uploadGameSystemCover.mockResolvedValue("https://cdn.test/covers/cairn.jpg");
    const api = adminApi({ "POST /admin/game-systems": {} });
    await renderApp("/admin");
    await screen.findByRole("heading", { name: "Додати систему гри" });

    const cover = new File(["x"], "cover.png", { type: "image/png" });
    await userEvent.type(nameField(), "Cairn");
    await userEvent.upload(screen.getByLabelText("Обкладинка"), cover);
    await userEvent.click(addButton());

    await waitFor(() => expect(sent(api, "POST /admin/game-systems")).toBe(1));
    expect(uploads.uploadGameSystemCover).toHaveBeenCalledWith(cover, "test-token");
    expect(bodyOf(api, "POST /admin/game-systems").imageUrl).toBe("https://cdn.test/covers/cairn.jpg");
  });

  it("keeps what was typed and shows the error when the cover upload fails — nothing is saved", async () => {
    uploads.uploadGameSystemCover.mockRejectedValue(new Error("Upload failed (403)"));
    const api = adminApi({ "POST /admin/game-systems": {} });
    await renderApp("/admin");
    await screen.findByRole("heading", { name: "Додати систему гри" });

    await userEvent.type(nameField(), "Cairn");
    await userEvent.upload(screen.getByLabelText("Обкладинка"), new File(["x"], "cover.png", { type: "image/png" }));
    await userEvent.click(addButton());

    expect(await screen.findByText("Upload failed (403)")).toBeInTheDocument();
    expect(nameField()).toHaveValue("Cairn");
    expect(sent(api, "POST /admin/game-systems")).toBe(0);
    expect(addButton()).toBeEnabled(); // and it can be tried again
  });

  it("keeps what was typed and shows the error when the server refuses", async () => {
    adminApi({ "POST /admin/game-systems": () => fail(409, "A system with this name already exists") });
    await renderApp("/admin");
    await screen.findByRole("heading", { name: "Додати систему гри" });

    await userEvent.type(nameField(), "D&D");
    await userEvent.click(addButton());

    expect(await screen.findByText("A system with this name already exists")).toBeInTheDocument();
    expect(nameField()).toHaveValue("D&D");
  });
});

describe("AdminDashboard — game systems", () => {
  const SYSTEMS = {
    systems: [
      { systemId: "s1", slug: "dnd", name: "D&D", description: "Героїчна гра", aliases: ["DnD", "ДнД"], displayIndex: 0, sessionCount: 48 },
      { systemId: "s2", slug: "cairn", name: "Cairn", description: "Мінімалізм", aliases: [], displayIndex: 1, sessionCount: 0, imageUrl: "https://cdn.test/cairn.jpg" },
    ],
    unmatched: [],
  };

  async function openSystem(name: string) {
    const card = await section("Системи");
    await open(card, /Показати список \(2\)/);
    await userEvent.click(card.getByText(name));
    const row = card.getByText(name).closest("details") as HTMLElement;
    return { card, row: within(row) };
  }

  it("keeps a long list folded until asked, and says how long it is", async () => {
    adminApi({ "GET /game-systems": SYSTEMS });
    await renderApp("/admin");
    const card = await section("Системи");
    expect(await card.findByText("Показати список (2)")).toBeInTheDocument();
    expect(card.getByText("48 ігор")).toBeInTheDocument();
  });

  it("says when there are no systems yet", async () => {
    adminApi();
    await renderApp("/admin");
    expect(await screen.findByText("Системи ще не додані.")).toBeInTheDocument();
    expect(screen.queryByText(/Показати список/)).not.toBeInTheDocument();
  });

  it("saves the edited name, description and synonyms — and leaves the address alone unless it was edited", async () => {
    const api = adminApi({ "GET /game-systems": SYSTEMS, "PATCH /admin/game-systems/s1": {} });
    await renderApp("/admin");
    const { row } = await openSystem("D&D");

    expect(row.getByLabelText("Синоніми (через кому)")).toHaveValue("DnD, ДнД");
    await userEvent.clear(row.getByLabelText("Назва"));
    await userEvent.type(row.getByLabelText("Назва"), "Dungeons & Dragons");
    await userEvent.type(row.getByLabelText("Синоніми (через кому)"), ", D20");
    await userEvent.click(row.getByRole("button", { name: "Зберегти" }));

    expect(await row.findByText("Збережено.")).toBeInTheDocument();
    expect(bodyOf(api, "PATCH /admin/game-systems/s1")).toEqual({
      name: "Dungeons & Dragons",
      description: "Героїчна гра",
      aliases: ["DnD", "ДнД", "D20"],
    });
    expect(sent(api, "GET /game-systems")).toBe(2);
  });

  it("sends the page address too when that was changed", async () => {
    const api = adminApi({ "GET /game-systems": SYSTEMS, "PATCH /admin/game-systems/s1": {} });
    await renderApp("/admin");
    const { row } = await openSystem("D&D");

    const slug = row.getByLabelText(/Адреса сторінки/);
    await userEvent.clear(slug);
    await userEvent.type(slug, "  dungeons-and-dragons ");
    await userEvent.click(row.getByRole("button", { name: "Зберегти" }));

    await waitFor(() => expect(sent(api, "PATCH /admin/game-systems/s1")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/game-systems/s1").slug).toBe("dungeons-and-dragons");
  });

  it("can't save a system without a name", async () => {
    adminApi({ "GET /game-systems": SYSTEMS });
    await renderApp("/admin");
    const { row } = await openSystem("D&D");

    await userEvent.clear(row.getByLabelText("Назва"));

    expect(row.getByRole("button", { name: "Зберегти" })).toBeDisabled();
  });

  it("shows the server's reason when saving fails", async () => {
    adminApi({ "GET /game-systems": SYSTEMS, "PATCH /admin/game-systems/s1": () => fail(409, "That address is taken") });
    await renderApp("/admin");
    const { row } = await openSystem("D&D");

    await userEvent.click(row.getByRole("button", { name: "Зберегти" }));

    expect(await row.findByText("That address is taken")).toBeInTheDocument();
    expect(row.queryByText("Збережено.")).not.toBeInTheDocument();
  });

  it("deletes a system only after confirming, naming it in the question", async () => {
    const api = adminApi({ "GET /game-systems": SYSTEMS, "DELETE /admin/game-systems/s1": {} });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await renderApp("/admin");
    const { row } = await openSystem("D&D");

    await userEvent.click(row.getByRole("button", { name: "Видалити" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("«D&D»"));
    expect(sent(api, "DELETE /admin/game-systems/s1")).toBe(0);

    confirm.mockReturnValue(true);
    await userEvent.click(row.getByRole("button", { name: "Видалити" }));
    await waitFor(() => expect(sent(api, "DELETE /admin/game-systems/s1")).toBe(1));
  });

  it("saves a new cover as soon as it is chosen", async () => {
    uploads.uploadGameSystemCover.mockResolvedValue("https://cdn.test/new.jpg");
    const api = adminApi({ "GET /game-systems": SYSTEMS, "PATCH /admin/game-systems/s1": {} });
    await renderApp("/admin");
    const { row } = await openSystem("D&D");

    await userEvent.upload(row.getByLabelText("Обкладинка"), new File(["x"], "c.png", { type: "image/png" }));

    expect(await row.findByText("Обкладинку збережено.")).toBeInTheDocument();
    expect(bodyOf(api, "PATCH /admin/game-systems/s1")).toEqual({ imageUrl: "https://cdn.test/new.jpg" });
  });

  it("offers to remove a cover only when there is one, and removes it by sending an empty address", async () => {
    const api = adminApi({ "GET /game-systems": SYSTEMS, "PATCH /admin/game-systems/s2": {} });
    await renderApp("/admin");
    const card = await section("Системи");
    await open(card, /Показати список/);

    await userEvent.click(card.getByText("D&D"));
    const dnd = within(card.getByText("D&D").closest("details") as HTMLElement);
    expect(dnd.queryByRole("button", { name: "Прибрати обкладинку" })).not.toBeInTheDocument();
    expect(dnd.getByText("Обкладинка")).toBeInTheDocument();

    await userEvent.click(card.getByText("Cairn"));
    const cairn = within(card.getByText("Cairn").closest("details") as HTMLElement);
    expect(cairn.getByText("Замінити обкладинку")).toBeInTheDocument();
    await userEvent.click(cairn.getByRole("button", { name: "Прибрати обкладинку" }));

    await waitFor(() => expect(sent(api, "PATCH /admin/game-systems/s2")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/game-systems/s2")).toEqual({ imageUrl: "" });
  });

  it("lists games no system claims, with an example title only when it adds something", async () => {
    adminApi({
      "GET /game-systems": {
        ...SYSTEMS,
        unmatched: [
          { prefix: "Каїрн", count: 3, exampleTitle: "Каїрн: Зелена пустка" },
          { prefix: "Шахи", count: 1, exampleTitle: "Шахи" },
        ],
      },
    });
    await renderApp("/admin");

    const card = await section("Системи");
    expect(await card.findByRole("heading", { level: 3, name: "Не розпізнані ігри" })).toBeInTheDocument();
    const items = card.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("3Каїрн — Каїрн: Зелена пустка");
    expect(items[1]).toHaveTextContent("1Шахи");
    expect(items[1]).not.toHaveTextContent("—");
  });

  it("has no unrecognised-games block when everything matches", async () => {
    adminApi({ "GET /game-systems": SYSTEMS });
    await renderApp("/admin");
    await section("Системи");
    expect(screen.queryByText("Не розпізнані ігри")).not.toBeInTheDocument();
  });
});

describe("AdminDashboard — games", () => {
  const USERS = [
    { userId: "222", firstName: "Петро", lastName: "Ведучий", telegramOrViberContact: "", roles: ["dm"] },
    { userId: "111", firstName: "Марія", lastName: "Майстер", telegramOrViberContact: "", roles: ["dm"] },
  ];
  const G1 = game({ pollId: "p1", questionText: "Оцінка (D&D: Шахти)", gmUserId: undefined, gmDisplayName: undefined });
  const G2 = game({ pollId: "p2", questionText: "Оцінка (Cairn: Пустка)", gmUserId: "111" });

  async function gamesCard() {
    const card = await section("Ігри");
    await open(card, /Показати список/);
    return card;
  }

  it("starts with the games that have no game master", async () => {
    const api = adminApi({ "GET /game-log": { games: [G1], hasMore: false } });
    await renderApp("/admin");
    await gamesCard();

    expect(queryOf(api, "/game-log")).toEqual({ limit: "30", offset: "0", sortBy: "date", sortDir: "desc", hasGm: "false" });
    expect(screen.getByLabelText("Показати лише ігри без майстра")).toBeChecked();
  });

  it("shows all games once that filter is off", async () => {
    const api = adminApi({
      "GET /game-log": ({ url }) => ({ games: url.searchParams.get("hasGm") === "false" ? [G1] : [G1, G2], hasMore: false }),
    });
    await renderApp("/admin");
    const card = await gamesCard();
    expect(card.getAllByRole("textbox")).toHaveLength(1);

    await userEvent.click(card.getByLabelText("Показати лише ігри без майстра"));

    await waitFor(() => expect(card.getAllByRole("textbox")).toHaveLength(2));
    expect(queryOf(api, "/game-log")).not.toHaveProperty("hasGm");
  });

  it("says what an empty list means, depending on the filter", async () => {
    adminApi();
    await renderApp("/admin");
    const card = await section("Ігри");
    expect(await card.findByText("Усі ігри мають майстра.")).toBeInTheDocument();

    await userEvent.click(card.getByLabelText("Показати лише ігри без майстра"));
    expect(await card.findByText("Поки що немає жодної записаної гри.")).toBeInTheDocument();
  });

  it("gives each game's title and game master, masters in alphabetical order", async () => {
    adminApi({ "GET /admin/users": { users: USERS }, "GET /game-log": { games: [G2], hasMore: false } });
    await renderApp("/admin");
    const card = await gamesCard();

    expect(card.getByRole("textbox")).toHaveValue("Cairn: Пустка");
    const select = card.getByRole("combobox");
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(3));
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["— Без майстра —", "Марія Майстер", "Петро Ведучий"]);
    expect(select).toHaveValue("111");
  });

  it("assigns a game master as soon as one is picked", async () => {
    const api = adminApi({ "GET /admin/users": { users: USERS }, "GET /game-log": { games: [G1], hasMore: false }, "PATCH /admin/game-log/p1": {} });
    await renderApp("/admin");
    const card = await gamesCard();
    await waitFor(() => expect(within(card.getByRole("combobox")).getAllByRole("option")).toHaveLength(3));

    await userEvent.selectOptions(card.getByRole("combobox"), "222");

    await waitFor(() => expect(sent(api, "PATCH /admin/game-log/p1")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/game-log/p1")).toEqual({ gmUserId: "222" });
  });

  it("clears the game master with null, not an empty string", async () => {
    const api = adminApi({ "GET /admin/users": { users: USERS }, "GET /game-log": { games: [G2], hasMore: false }, "PATCH /admin/game-log/p2": {} });
    await renderApp("/admin");
    const card = await gamesCard();
    await waitFor(() => expect(within(card.getByRole("combobox")).getAllByRole("option")).toHaveLength(3));

    await userEvent.selectOptions(card.getByRole("combobox"), "");

    await waitFor(() => expect(sent(api, "PATCH /admin/game-log/p2")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/game-log/p2")).toEqual({ gmUserId: null });
  });

  it("saves a renamed game when the field is left — and not when nothing changed or it was emptied", async () => {
    const api = adminApi({ "GET /game-log": { games: [G1], hasMore: false }, "PATCH /admin/game-log/p1": {} });
    await renderApp("/admin");
    const card = await gamesCard();
    const title = card.getByRole("textbox");

    await userEvent.click(title);
    await userEvent.tab();
    expect(sent(api, "PATCH /admin/game-log/p1")).toBe(0);

    await userEvent.clear(title);
    await userEvent.tab();
    expect(sent(api, "PATCH /admin/game-log/p1")).toBe(0);

    await userEvent.type(title, "  D&D: Руїни  ");
    await userEvent.tab();
    await waitFor(() => expect(sent(api, "PATCH /admin/game-log/p1")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/game-log/p1")).toEqual({ questionText: "D&D: Руїни" });
  });

  it("shows the error next to the game when saving fails", async () => {
    adminApi({ "GET /game-log": { games: [G1], hasMore: false }, "PATCH /admin/game-log/p1": () => fail(500, "Save failed") });
    await renderApp("/admin");
    const card = await gamesCard();

    await userEvent.type(card.getByRole("textbox"), "!");
    await userEvent.tab();

    expect(await card.findByText("Save failed")).toBeInTheDocument();
  });

  it("loads further pages after the ones already shown", async () => {
    const page = (ids: string[]) => ids.map((id) => game({ pollId: id, questionText: `Оцінка (Гра ${id})` }));
    const api = adminApi({
      "GET /game-log": ({ url }) =>
        url.searchParams.get("offset") === "0" ? { games: page(["a", "b"]), hasMore: true } : { games: page(["c"]), hasMore: false },
    });
    await renderApp("/admin");
    const card = await gamesCard();
    expect(card.getAllByRole("textbox")).toHaveLength(2);

    await userEvent.click(card.getByRole("button", { name: "Завантажити ще" }));

    await waitFor(() => expect(card.getAllByRole("textbox")).toHaveLength(3));
    expect(queryOf(api, "/game-log").offset).toBe("2");
    expect(card.queryByRole("button", { name: "Завантажити ще" })).not.toBeInTheDocument();
  });

  it("shows a failure to load the list", async () => {
    adminApi({ "GET /game-log": () => fail(500, "Game log unavailable") });
    await renderApp("/admin");
    expect(await screen.findByText("Game log unavailable")).toBeInTheDocument();
  });
});

describe("AdminDashboard — media", () => {
  const ITEMS = [
    { mediaId: "m1", kind: "photo", url: "https://cdn.test/1.jpg", caption: "Перша", displayIndex: 0, createdAt: "2026-09-01T10:00:00.000Z" },
    { mediaId: "m2", kind: "video", url: "https://cdn.test/2.mp4", posterUrl: "https://cdn.test/2.jpg", displayIndex: 1, createdAt: "2026-09-02T10:00:00.000Z" },
    { mediaId: "m3", kind: "photo", url: "https://cdn.test/3.jpg", displayIndex: 2, createdAt: "2026-09-03T10:00:00.000Z" },
  ];

  async function mediaCard() {
    const card = await section("Медіа");
    await open(card, /Показати список \(3\)/);
    return card;
  }

  it("says when nothing is uploaded yet", async () => {
    adminApi();
    await renderApp("/admin");
    expect(await screen.findByText("Ще нічого не завантажено.")).toBeInTheDocument();
  });

  it("lists the files with their captions, and a video by its poster", async () => {
    adminApi({ "GET /media": { items: ITEMS } });
    await renderApp("/admin");
    const card = await mediaCard();

    expect(card.getAllByPlaceholderText("Підпис (необов'язково)")).toHaveLength(3);
    expect(card.getByDisplayValue("Перша")).toBeInTheDocument();
    const images = card.getAllByRole("presentation") as HTMLImageElement[];
    expect(images.map((i) => i.getAttribute("src"))).toEqual(["https://cdn.test/1.jpg", "https://cdn.test/2.jpg", "https://cdn.test/3.jpg"]);
  });

  it("can't move the first one up or the last one down", async () => {
    adminApi({ "GET /media": { items: ITEMS } });
    await renderApp("/admin");
    const card = await mediaCard();

    const up = card.getAllByRole("button", { name: "Пересунути вище" });
    const down = card.getAllByRole("button", { name: "Пересунути нижче" });
    expect(up.map((b) => (b as HTMLButtonElement).disabled)).toEqual([true, false, false]);
    expect(down.map((b) => (b as HTMLButtonElement).disabled)).toEqual([false, false, true]);
  });

  it("saves a new order by renumbering only the files that moved", async () => {
    const api = adminApi({ "GET /media": { items: ITEMS }, "PATCH /admin/media/m1": {}, "PATCH /admin/media/m2": {}, "PATCH /admin/media/m3": {} });
    await renderApp("/admin");
    const card = await mediaCard();

    await userEvent.click(card.getAllByRole("button", { name: "Пересунути нижче" })[0]); // m1 below m2

    await waitFor(() => expect(sent(api, "PATCH /admin/media/m1")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/media/m1")).toEqual({ displayIndex: 1 });
    expect(bodyOf(api, "PATCH /admin/media/m2")).toEqual({ displayIndex: 0 });
    expect(sent(api, "PATCH /admin/media/m3")).toBe(0);
  });

  it("shows the new order at once, and says so when saving it fails", async () => {
    adminApi({ "GET /media": { items: ITEMS }, "PATCH /admin/media/m3": () => fail(500, "Reorder failed"), "PATCH /admin/media/m2": {} });
    await renderApp("/admin");
    const card = await mediaCard();

    await userEvent.click(card.getAllByRole("button", { name: "Пересунути вище" })[2]); // m3 above m2

    expect(await card.findByText("Reorder failed")).toBeInTheDocument();
    expect(card.getAllByPlaceholderText("Підпис (необов'язково)")).toHaveLength(3);
  });

  it("saves a caption when the field is left, but only if it changed", async () => {
    const api = adminApi({ "GET /media": { items: ITEMS }, "PATCH /admin/media/m1": {} });
    await renderApp("/admin");
    const card = await mediaCard();
    const caption = card.getByDisplayValue("Перша");

    await userEvent.click(caption);
    await userEvent.tab();
    expect(sent(api, "PATCH /admin/media/m1")).toBe(0);

    await userEvent.type(caption, " сторінка");
    await userEvent.tab();
    await waitFor(() => expect(sent(api, "PATCH /admin/media/m1")).toBe(1));
    expect(bodyOf(api, "PATCH /admin/media/m1")).toEqual({ caption: "Перша сторінка" });
  });

  it("deletes a file only after confirming", async () => {
    const api = adminApi({ "GET /media": { items: ITEMS }, "DELETE /admin/media/m3": {} });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await renderApp("/admin");
    const card = await mediaCard();

    await userEvent.click(card.getAllByRole("button", { name: "Видалити" })[2]);
    expect(confirm).toHaveBeenCalledWith("Видалити цей файл? Дію не можна скасувати.");
    expect(sent(api, "DELETE /admin/media/m3")).toBe(0);

    confirm.mockReturnValue(true);
    await userEvent.click(card.getAllByRole("button", { name: "Видалити" })[2]);
    await waitFor(() => expect(sent(api, "DELETE /admin/media/m3")).toBe(1));
  });

  it("shows why a delete failed, and lets the admin try again", async () => {
    adminApi({ "GET /media": { items: ITEMS }, "DELETE /admin/media/m3": () => fail(500, "Delete failed") });
    await renderApp("/admin");
    const card = await mediaCard();

    await userEvent.click(card.getAllByRole("button", { name: "Видалити" })[2]);

    expect(await card.findByText("Delete failed")).toBeInTheDocument();
    expect(card.getAllByRole("button", { name: "Видалити" })[2]).toBeEnabled();
  });

  describe("uploading", () => {
    const input = () => screen.getByLabelText("Додати фото або відео");
    const photo = (name: string) => new File(["x"], name, { type: "image/jpeg" });
    const video = (name: string) => new File(["x"], name, { type: "video/mp4" });

    it("adds each file to the gallery: a photo by its address, a video with its poster", async () => {
      uploads.uploadMediaFile.mockImplementation(async (file: File) =>
        file.type.startsWith("video/")
          ? { kind: "video", url: "https://cdn.test/v.mp4", posterUrl: "https://cdn.test/v.jpg", longerThanRecommended: false }
          : { kind: "photo", url: "https://cdn.test/p.jpg" }
      );
      const bodies: unknown[] = [];
      const api = adminApi({ "POST /admin/media": ({ body }) => (bodies.push(body), {}) });
      await renderApp("/admin");
      await screen.findByLabelText("Додати фото або відео");

      await userEvent.upload(input(), [photo("a.jpg"), video("b.mp4")]);

      await waitFor(() => expect(bodies).toHaveLength(2));
      expect(bodies).toEqual([
        { kind: "photo", url: "https://cdn.test/p.jpg" },
        { kind: "video", url: "https://cdn.test/v.mp4", posterUrl: "https://cdn.test/v.jpg" },
      ]);
      await waitFor(() => expect(sent(api, "GET /media")).toBe(2)); // the list is refreshed
    });

    it("counts progress while it works, one file at a time", async () => {
      const first = deferred<{ kind: "photo"; url: string }>();
      uploads.uploadMediaFile.mockReturnValueOnce(first.promise).mockResolvedValue({ kind: "photo", url: "https://cdn.test/2.jpg" });
      adminApi({ "POST /admin/media": {} });
      await renderApp("/admin");
      await screen.findByLabelText("Додати фото або відео");

      await userEvent.upload(input(), [photo("a.jpg"), photo("b.jpg")]);

      expect(await screen.findByText("Завантажено 0 з 2…")).toBeInTheDocument();
      expect(input()).toBeDisabled();
      expect(uploads.uploadMediaFile).toHaveBeenCalledTimes(1); // b waits for a

      first.resolve({ kind: "photo", url: "https://cdn.test/1.jpg" });
      await waitFor(() => expect(screen.queryByText(/Завантажено \d з 2/)).not.toBeInTheDocument());
      expect(uploads.uploadMediaFile).toHaveBeenCalledTimes(2);
      expect(input()).toBeEnabled();
    });

    it("lists the files that failed by name and still adds the others", async () => {
      uploads.uploadMediaFile.mockImplementation(async (file: File) => {
        if (file.name === "bad.jpg") throw new Error("Upload failed (403)");
        return { kind: "photo", url: `https://cdn.test/${file.name}` };
      });
      const bodies: unknown[] = [];
      adminApi({ "POST /admin/media": ({ body }) => (bodies.push(body), {}) });
      await renderApp("/admin");
      await screen.findByLabelText("Додати фото або відео");

      await userEvent.upload(input(), [photo("bad.jpg"), photo("good.jpg")]);

      expect(await screen.findByText("bad.jpg: Upload failed (403)")).toBeInTheDocument();
      expect(bodies).toEqual([{ kind: "photo", url: "https://cdn.test/good.jpg" }]);
    });

    it("names a file whose record the server refused to save", async () => {
      uploads.uploadMediaFile.mockResolvedValue({ kind: "photo", url: "https://cdn.test/a.jpg" });
      adminApi({ "POST /admin/media": () => fail(400, "Not one of our files") });
      await renderApp("/admin");
      await screen.findByLabelText("Додати фото або відео");

      await userEvent.upload(input(), photo("a.jpg"));

      expect(await screen.findByText("a.jpg: Not one of our files")).toBeInTheDocument();
    });

    it("warns about a video that is longer than recommended", async () => {
      uploads.uploadMediaFile.mockResolvedValue({ kind: "video", url: "https://cdn.test/v.mp4", posterUrl: "https://cdn.test/v.jpg", longerThanRecommended: true });
      adminApi({ "POST /admin/media": {} });
      await renderApp("/admin");
      await screen.findByLabelText("Додати фото або відео");

      await userEvent.upload(input(), video("long.mp4"));

      expect(await screen.findByText(/Деякі відео довші за ~30 секунд/)).toBeInTheDocument();
    });
  });
});
