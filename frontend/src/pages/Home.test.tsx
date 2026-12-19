import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { deferred, fail, mockApi } from "../test/api";
import { homeApi } from "../test/fixtures";
import { renderApp } from "../test/render";

const meta = (selector: string) => document.querySelector(selector)?.getAttribute("content");

describe("Home", () => {
  it("shows the page at once, with dots where live figures will be, then fills them in", async () => {
    const systems = deferred<unknown>();
    mockApi({ ...homeApi(), "GET /game-systems": () => systems.promise });

    await renderApp("/");

    // The copy needs no data: it is there from the first paint…
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Збираємось за столом");
    expect(screen.getAllByText(/Перша гра — безкоштовно/).length).toBeGreaterThan(0);
    // …and the figures that do are dots until the API answers.
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: /200\+ ігор/ })).not.toBeInTheDocument();

    systems.resolve({ systems: homeApi()["GET /game-systems"].systems });

    expect(await screen.findByRole("heading", { name: /200\+ ігор/ })).toBeInTheDocument();
    expect(screen.queryAllByRole("status")).toHaveLength(0);
  });

  it("rounds the club's figures down rather than quoting them exactly", async () => {
    mockApi(homeApi());
    await renderApp("/");

    const evidence = (await screen.findByRole("heading", { name: /200\+ ігор/ })).closest("section")!;
    expect(within(evidence).getByText("200+")).toBeInTheDocument();   // 237 games
    expect(within(evidence).getByText("1100+")).toBeInTheDocument();  // 1105 seats
    expect(within(evidence).getByText("8.9")).toBeInTheDocument();    // the average is exact
    expect(within(evidence).getByText("3")).toBeInTheDocument();      // systems
  });

  it("links every system by its readable address, showing how much it has been played", async () => {
    mockApi(homeApi());
    await renderApp("/");

    const section = (await screen.findByRole("heading", { name: "Фентезі, жахи, пірати, вампіри, кіберпанк" })).closest("section")!;
    const dnd = within(section).getByRole("link", { name: /D&D/ });
    expect(dnd).toHaveAttribute("href", "/game-systems/dnd");
    expect(dnd).toHaveTextContent("40+"); // 48 games, shown rounded down
    const blades = within(section).getByRole("link", { name: /Клинки в пітьмі/ });
    expect(blades).toHaveAttribute("href", "/game-systems/klynky-v-pitmi");
    expect(blades).toHaveTextContent("4"); // small counts are shown exactly
  });

  it("lists the latest games and the game masters, linking to their pages", async () => {
    mockApi(homeApi());
    await renderApp("/");

    expect((await screen.findAllByRole("link", { name: /D&D: Шахти/ }))[0]).toHaveAttribute("href", "/game-log/p1");
    const masters = screen.getByRole("heading", { name: "Майстри гри" }).closest("section")!;
    expect(within(masters).getByRole("link", { name: /Марія Майстер/ })).toHaveAttribute("href", "/game-masters/111");
  });

  it("asks the API for exactly what it shows", async () => {
    const api = mockApi(homeApi());
    await renderApp("/");
    await screen.findByRole("heading", { name: /200\+ ігор/ });

    expect(api.requests().sort()).toEqual(["GET /game-log", "GET /game-masters", "GET /game-systems", "GET /statistics"]);
    expect(api.fetch.mock.calls.map(([url]) => String(url)).find((url) => url.includes("/game-log"))).toContain("limit=3");
  });

  it("still works, minus the live parts, when the API is down", async () => {
    mockApi({
      "GET /game-systems": () => fail(500, "down"),
      "GET /game-masters": () => fail(500, "down"),
      "GET /statistics": () => fail(500, "down"),
      "GET /game-log": () => fail(500, "down"),
    });

    await renderApp("/");

    await waitFor(() => expect(screen.queryAllByRole("status")).toHaveLength(0));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Збираємось за столом");
    expect(screen.getByText("Ще немає зіграних ігор.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /ігор\./ })).not.toBeInTheDocument();
    expect(screen.getAllByText(/Ми розташовані за адресою/).length).toBeGreaterThan(0);
  });

  it("loses only the section whose endpoint failed", async () => {
    mockApi({ ...homeApi(), "GET /game-masters": () => fail(500, "down") });
    await renderApp("/");

    expect(await screen.findByRole("heading", { name: /200\+ ігор/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Майстри гри" })).not.toBeInTheDocument(); // the whole section drops out
    expect(screen.getByRole("heading", { name: "Фентезі, жахи, пірати, вампіри, кіберпанк" })).toBeInTheDocument();
  });

  it("sets its search-engine title, description and canonical address", async () => {
    mockApi(homeApi());
    await renderApp("/");
    await screen.findByRole("heading", { name: /200\+ ігор/ });

    expect(document.title).toBe("Настільні рольові ігри та D&D у Вінниці | DnA Club");
    expect(document.title.length).toBeLessThanOrEqual(60);
    expect(meta('meta[name="description"]')).toContain("Клуб настільних рольових ігор");
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute("href", "https://dnaclub.com.ua/");
  });

  describe("FAQ", () => {
    it("has ten questions that open and close without any script", async () => {
      mockApi(homeApi());
      await renderApp("/");

      const items = document.querySelectorAll<HTMLDetailsElement>("details.group");
      expect(items).toHaveLength(10);
      for (const item of items) {
        expect(item.querySelector("summary h3")?.textContent).toMatch(/\?$/);
        expect(item.open).toBe(false);
      }
    });

    it("answers what a newcomer asks: the price, the age, the address, the hours", async () => {
      mockApi(homeApi());
      await renderApp("/");

      const answers = [...document.querySelectorAll("details.group")].map((d) => d.textContent ?? "").join("\n");
      expect(answers).toContain("500 гривень на місяць");
      expect(answers).toContain("Від 16 років");
      expect(answers).toContain("вул. Дмитра Майбороди, 2А, Вінниця");
      expect(answers).toContain("з 19:00 до 23:00");
      expect(answers).toContain("шахи, Northgard");
    });

    it("links to the systems, signup and Telegram from inside answers", async () => {
      mockApi(homeApi());
      await renderApp("/");

      const hrefs = [...document.querySelectorAll("details.group a")].map((a) => a.getAttribute("href"));
      expect(hrefs).toContain("/game-systems");
      expect(hrefs).toContain("/signup");
      expect(hrefs).toContain("https://t.me/Guchara");
    });

    it("is also published as FAQPage structured data, in plain text", async () => {
      mockApi(homeApi());
      await renderApp("/");

      const scripts = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent ?? ""));
      const faq = scripts.find((s) => s["@type"] === "FAQPage");

      expect(faq.mainEntity).toHaveLength(10);
      for (const entry of faq.mainEntity) {
        expect(entry["@type"]).toBe("Question");
        expect(entry.name).toMatch(/\?$/);
        expect(entry.acceptedAnswer.text.length).toBeGreaterThan(5);
        expect(entry.acceptedAnswer.text).not.toMatch(/<\/?\w+>/); // no <systemsLink> markup leaking into Google
      }
      expect(JSON.stringify(faq)).toContain("2А");
    });
  });

  it("gives the address and map a section of their own", async () => {
    mockApi(homeApi());
    await renderApp("/");
    const where = screen.getByRole("heading", { name: "Ми у Вінниці" }).closest("section")!;
    expect(where).toHaveTextContent("вул. Дмитра Майбороди, 2А, Вінниця");
    expect(within(where).getByTitle("Розташування клубу на карті")).toHaveAttribute("src", expect.stringContaining("google.com/maps"));
  });

  it("loads the calendar embed lazily — it is far down the page", async () => {
    mockApi(homeApi());
    await renderApp("/");
    expect(screen.getByTitle("Найближчі ігри")).toHaveAttribute("loading", "lazy");
  });
});
