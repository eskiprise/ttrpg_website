import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { deferred, fail, mockApi, type MockedApi } from "../test/api";
import { loginAs, renderApp } from "../test/render";

const GAME = {
  pollId: "p1",
  questionText: "Оцінка (D&D: Шахти)",
  createdAt: "2026-09-10T10:00:00.000Z",
  gmDisplayName: "Марія Майстер",
  gmUserId: "111",
  playerCount: 3,
  averageScore: 8.7,
  myRating: null,
  voters: [
    { displayName: "Silent Raven", rating: 10, answeredAt: "2026-09-10T12:00:00.000Z" },
    { displayName: "Grim Golem", rating: 9, answeredAt: "2026-09-10T12:01:00.000Z" },
    { displayName: "Lucky Bard", rating: 7, answeredAt: "2026-09-10T12:02:00.000Z" },
  ],
};

const guestApi = () => ({ "GET /game-log/p1": { game: GAME }, "GET /game-log/p1/comments": { comments: [] } });
const adminApi = () => ({
  ...guestApi(),
  ...loginAs({ userId: "999", firstName: "Адмін" }, true),
  "GET /admin/users": { users: [{ userId: "111", firstName: "Марія", lastName: "Майстер" }, { userId: "222", firstName: "Петро", lastName: "Ведучий" }] },
});

const calls = (api: MockedApi, line: string) => api.requests().filter((r) => r === line).length;
const deleteRequest = (api: MockedApi) => api.fetch.mock.calls.find(([, init]) => init?.method === "DELETE");

describe("GameDetail", () => {
  it("shows the game: title, date, GM, average and who voted what", async () => {
    mockApi(guestApi());
    await renderApp("/game-log/p1");

    expect(await screen.findByRole("heading", { level: 1, name: "D&D: Шахти" })).toBeInTheDocument();
    expect(screen.getByText("Марія Майстер")).toBeInTheDocument();
    expect(screen.getByText("8.7")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Хто голосував" })).toBeInTheDocument();
    expect(screen.getByText("Silent Raven")).toBeInTheDocument();
    expect(screen.getByText("Lucky Bard").closest("div")).toHaveTextContent("7 / 10");
  });

  it("is titled after the game", async () => {
    mockApi(guestApi());
    await renderApp("/game-log/p1");
    await screen.findByRole("heading", { level: 1 });
    expect(document.title).toBe("D&D: Шахти | DnA Club");
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute("href", "https://dnaclub.com.ua/game-log/p1");
  });

  it("says so when nobody voted", async () => {
    mockApi({ ...guestApi(), "GET /game-log/p1": { game: { ...GAME, voters: [], playerCount: 0, averageScore: null } } });
    await renderApp("/game-log/p1");
    expect(await screen.findByText("Ще ніхто не проголосував.")).toBeInTheDocument();
  });

  it("shows the API's message for a game that does not exist", async () => {
    mockApi({ "GET /game-log/p1": () => fail(404, "Game not found") });
    await renderApp("/game-log/p1");
    expect(await screen.findByText("Game not found")).toBeInTheDocument();
  });

  it("links back to the log", async () => {
    mockApi(guestApi());
    await renderApp("/game-log/p1");
    await screen.findByRole("heading", { level: 1 });
    expect(within(screen.getByRole("main")).getByRole("link", { name: /Історія ігор/ })).toHaveAttribute("href", "/game-log");
  });

  describe("who can edit or delete", () => {
    it("offers neither to a visitor", async () => {
      mockApi(guestApi());
      await renderApp("/game-log/p1");
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByRole("button", { name: "Редагувати гру" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Видалити гру" })).not.toBeInTheDocument();
    });

    it("offers neither to a signed-in member who is not an admin", async () => {
      mockApi({ ...guestApi(), ...loginAs({ userId: "4242" }) });
      await renderApp("/game-log/p1");
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByRole("button", { name: "Видалити гру" })).not.toBeInTheDocument();
    });

    it("offers both to an admin", async () => {
      mockApi(adminApi());
      await renderApp("/game-log/p1");
      expect(await screen.findByRole("button", { name: "Редагувати гру" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Видалити гру" })).toBeInTheDocument();
    });
  });

  describe("deleting a game (admin)", () => {
    it("asks first, and says what goes with the game", async () => {
      const api = mockApi(adminApi());
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

      await user.click(await screen.findByRole("button", { name: "Видалити гру" }));

      const dialog = screen.getByRole("alertdialog");
      expect(dialog).toHaveTextContent("Видалити цю гру?");
      expect(dialog).toHaveTextContent("усі оцінки, відгуки та коментарі");
      expect(dialog).toHaveTextContent("Це не можна скасувати");
      expect(deleteRequest(api)).toBeUndefined(); // nothing sent yet
    });

    it("does nothing if the admin backs out", async () => {
      const api = mockApi(adminApi());
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      await user.click(await screen.findByRole("button", { name: "Видалити гру" }));

      await user.click(screen.getByRole("button", { name: "Скасувати" }));

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(deleteRequest(api)).toBeUndefined();
      expect(screen.getByRole("heading", { level: 1, name: "D&D: Шахти" })).toBeInTheDocument();
    });

    it("toggles the confirmation with the trash button itself", async () => {
      mockApi(adminApi());
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      const trash = await screen.findByRole("button", { name: "Видалити гру" });
      await user.click(trash);
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      await user.click(trash);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("sends the delete with the admin's session and returns to the game log", async () => {
      const api = mockApi({ ...adminApi(), "DELETE /admin/game-log/p1": { status: 204 }, "GET /game-log": { games: [], hasMore: false, gamesPerMonth: [] }, "GET /game-systems": { systems: [] }, "GET /game-masters": { gameMasters: [] } });
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      await user.click(await screen.findByRole("button", { name: "Видалити гру" }));

      await user.click(screen.getByRole("button", { name: "Так, видалити" }));

      await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/game-log"));
      expect(screen.getByTestId("location")).not.toHaveTextContent("/game-log/p1");
      const [, init] = deleteRequest(api)!;
      expect(init.headers.Authorization).toBe("Bearer test-token");
      expect(calls(api, "DELETE /admin/game-log/p1")).toBe(1);
    });

    it("cannot be confirmed twice while the request is running", async () => {
      const hold = deferred<unknown>();
      const api = mockApi({ ...adminApi(), "DELETE /admin/game-log/p1": () => hold.promise });
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      await user.click(await screen.findByRole("button", { name: "Видалити гру" }));

      await user.click(screen.getByRole("button", { name: "Так, видалити" }));

      expect(screen.getByRole("button", { name: "Так, видалити" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Скасувати" })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Так, видалити" }));
      expect(calls(api, "DELETE /admin/game-log/p1")).toBe(1);
      hold.resolve({});
    });

    it("stays on the game and shows the error if the delete fails", async () => {
      mockApi({ ...adminApi(), "DELETE /admin/game-log/p1": () => fail(500, "Internal server error") });
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      await user.click(await screen.findByRole("button", { name: "Видалити гру" }));

      await user.click(screen.getByRole("button", { name: "Так, видалити" }));

      expect(await screen.findByText("Internal server error")).toBeInTheDocument();
      expect(screen.getByTestId("location")).toHaveTextContent("/game-log/p1");
      expect(screen.getByRole("button", { name: "Так, видалити" })).toBeEnabled(); // can try again
    });
  });

  describe("editing a game (admin)", () => {
    it("loads the members into the GM picker, preselecting the current GM", async () => {
      mockApi(adminApi());
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      await user.click(await screen.findByRole("button", { name: "Редагувати гру" }));

      expect(screen.getByLabelText("Назва гри")).toHaveValue("D&D: Шахти");
      const gm = await screen.findByLabelText("Майстер гри");
      await waitFor(() => expect([...gm.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["— Без майстра —", "Марія Майстер", "Петро Ведучий"]));
      expect(gm).toHaveValue("111");
    });

    it("saves a new title and GM, and shows them straight away", async () => {
      const api = mockApi({
        ...adminApi(),
        "PATCH /admin/game-log/p1": ({ body }) => ({ game: { ...GAME, questionText: body.questionText, gmDisplayName: "Петро Ведучий", gmUserId: body.gmUserId } }),
      });
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      await user.click(await screen.findByRole("button", { name: "Редагувати гру" }));

      const title = screen.getByLabelText("Назва гри");
      await user.clear(title);
      await user.type(title, "D&D: Виправлена назва");
      await waitFor(() => expect(screen.getByLabelText("Майстер гри").querySelectorAll("option")).toHaveLength(3));
      await user.selectOptions(screen.getByLabelText("Майстер гри"), "222");
      await user.click(screen.getByRole("button", { name: "Зберегти" }));

      expect(await screen.findByRole("heading", { level: 1, name: "D&D: Виправлена назва" })).toBeInTheDocument();
      const [, init] = api.fetch.mock.calls.find(([, i]) => i?.method === "PATCH")!;
      expect(JSON.parse(init.body)).toEqual({ questionText: "D&D: Виправлена назва", gmUserId: "222" });
      expect(screen.getByText("Петро Ведучий")).toBeInTheDocument();
      expect(screen.getByText("Silent Raven")).toBeInTheDocument(); // the voters stay: the PATCH reply has none
    });

    it("will not save an empty title", async () => {
      mockApi(adminApi());
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      await user.click(await screen.findByRole("button", { name: "Редагувати гру" }));

      await user.clear(screen.getByLabelText("Назва гри"));

      expect(screen.getByRole("button", { name: "Зберегти" })).toBeDisabled();
    });

    it("closes the delete confirmation when editing starts", async () => {
      mockApi(adminApi());
      const user = userEvent.setup();
      await renderApp("/game-log/p1");
      await user.click(await screen.findByRole("button", { name: "Видалити гру" }));
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Редагувати гру" }));

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });
});
