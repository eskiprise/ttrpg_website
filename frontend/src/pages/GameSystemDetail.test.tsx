import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, mockApi } from "../test/api";
import { game, system } from "../test/fixtures";
import { renderApp } from "../test/render";

const ID = "d1feef98-99be-492e-b522-cda9665fde93";
const meta = (selector: string) => document.querySelector(selector)?.getAttribute("content");

function detail(over: Parameters<typeof system>[0] = {}) {
  return {
    system: system({ aliases: ["D&D", "DnD", "Dungeons and Dragons", "Dungeons & Dragons", "ДнД", "5E"], ...over }),
    averageScore: 8.7,
    gameMasters: [{ displayName: "Марія Майстер", count: 22 }],
    games: [game(), game({ pollId: "p2" })],
  };
}

describe("GameSystemDetail", () => {
  it("shows the system with its name, description, rating and who runs it", async () => {
    mockApi({ [`GET /game-systems/dnd`]: detail() });
    await renderApp("/game-systems/dnd");

    expect(await screen.findByRole("heading", { level: 1, name: "D&D" })).toBeInTheDocument();
    expect(screen.getByText("Героїчна гра")).toBeInTheDocument();
    expect(screen.getByText("8.7")).toBeInTheDocument();
    expect(screen.getByText("Марія Майстер")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /D&D: Шахти/ })[0]).toHaveAttribute("href", "/game-log/p1");
  });

  it("lists the other names people search for, without repeating the name itself or near-duplicates", async () => {
    mockApi({ "GET /game-systems/dnd": detail() });
    await renderApp("/game-systems/dnd");

    expect(await screen.findByText("Інші назви: DnD, Dungeons and Dragons, ДнД, 5E")).toBeInTheDocument();
  });

  it("omits the line when a system has no other names", async () => {
    mockApi({ "GET /game-systems/dnd": detail({ aliases: [] }) });
    await renderApp("/game-systems/dnd");
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByText(/Інші назви/)).not.toBeInTheDocument();
  });

  it("is titled and described for searches like «D&D у Вінниці»", async () => {
    mockApi({ "GET /game-systems/dnd": detail() });
    await renderApp("/game-systems/dnd");
    await screen.findByRole("heading", { level: 1 });

    expect(document.title).toBe("D&D у Вінниці — де пограти | DnA Club");
    expect(document.title.length).toBeLessThanOrEqual(60);
    expect(meta('meta[name="description"]')).toBe(
      "Де пограти в D&D (DnD, Dungeons and Dragons, ДнД) у Вінниці: клуб настільних рольових ігор Dice & Adventures. Хто водить, оцінки гравців і зіграні ігри. Новачкам раді."
    );
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute("href", "https://dnaclub.com.ua/game-systems/dnd");
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });

  it("ends with an invitation that names the system, the city and the address", async () => {
    mockApi({ "GET /game-systems/dnd": detail() });
    await renderApp("/game-systems/dnd");

    expect(await screen.findByRole("heading", { name: "Хочете зіграти в D&D у Вінниці?" })).toBeInTheDocument();
    expect(screen.getByText(/вул\. Дмитра Майбороди, 2А, Вінниця/)).toBeInTheDocument();
  });

  describe("an old address", () => {
    it("moves an id URL to the system's readable address, loading the page only once", async () => {
      const api = mockApi({ [`GET /game-systems/${ID}`]: detail() });
      await renderApp(`/game-systems/${ID}`);

      await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/game-systems/dnd"));
      expect(screen.getByRole("heading", { level: 1, name: "D&D" })).toBeInTheDocument();
      expect(api.requests()).toEqual([`GET /game-systems/${ID}`]);
      expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute("href", "https://dnaclub.com.ua/game-systems/dnd");
    });

    it("moves a former slug to the current one", async () => {
      mockApi({ "GET /game-systems/dungeons-and-dragons": detail() });
      await renderApp("/game-systems/dungeons-and-dragons");
      await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/game-systems/dnd"));
    });

    it("stays put when the address is already the readable one", async () => {
      mockApi({ "GET /game-systems/dnd": detail() });
      await renderApp("/game-systems/dnd");
      await screen.findByRole("heading", { level: 1 });
      expect(screen.getByTestId("location")).toHaveTextContent("/game-systems/dnd");
    });
  });

  describe("a system that does not exist", () => {
    it("says so, and keeps the page out of search results", async () => {
      mockApi({ "GET /game-systems/nope": () => fail(404, "Game system not found") });
      await renderApp("/game-systems/nope");

      expect(await screen.findByText("Такої системи немає — можливо, її прибрали.")).toBeInTheDocument();
      // The tag is written by an effect that can run just after the text shows up.
      await waitFor(() => expect(document.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex"));
    });

    it("shows the API's own message for any other failure", async () => {
      mockApi({ "GET /game-systems/dnd": () => fail(500, "Internal server error") });
      await renderApp("/game-systems/dnd");
      expect(await screen.findByText("Internal server error")).toBeInTheDocument();
      expect(document.querySelector('meta[name="robots"]')).toBeNull();
    });
  });

  it("shows an invitation instead of an empty list for a system nobody has played yet", async () => {
    mockApi({ "GET /game-systems/new": { ...detail({ slug: "new", sessionCount: 0 }), games: [], averageScore: null, gameMasters: [] } });
    await renderApp("/game-systems/new");
    expect(await screen.findByText(/Ще жодної гри/)).toBeInTheDocument();
  });
});
