import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, mockApi } from "./test/api";
import { homeApi } from "./test/fixtures";
import { loginAs, renderApp } from "./test/render";

const quiet = {
  ...homeApi(),
  "GET /media": { items: [] },
  "GET /members": { members: [] },
  "GET /game-log": { games: [], hasMore: false, gamesPerMonth: [] },
};

const canonical = () => document.querySelector('link[rel="canonical"]')?.getAttribute("href");

describe("the public pages", () => {
  const pages: [path: string, heading: string][] = [
    ["/", "Збираємось за столом. Вирушаємо куди завгодно."],
    ["/about", "Про нас"],
    ["/game-masters", "Майстри гри"],
    ["/game-systems", "Ігри, у які ми граємо"],
    ["/game-log", "Історія ігор"],
    ["/statistics", "Статистика клубу"],
    ["/signup", "Приєднатися до клубу"],
  ];

  it.each(pages)("%s opens without an account, with the site's header and footer around it", async (path, heading) => {
    mockApi(quiet);
    await renderApp(path);

    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
  });

  it.each(pages)("%s has exactly one h1", async (path) => {
    mockApi(quiet);
    await renderApp(path);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it.each(pages)("%s sets a title of at most 60 characters and a canonical link to itself", async (path) => {
    mockApi(quiet);
    await renderApp(path);
    await screen.findByRole("heading", { level: 1 });

    await waitFor(() => expect(canonical()).toBe(`https://dnaclub.com.ua${path}`));
    expect(document.title.length).toBeGreaterThan(0);
    expect(document.title.length).toBeLessThanOrEqual(60);
    expect(document.querySelector('meta[name="description"]')?.getAttribute("content")?.length).toBeGreaterThan(20);
    expect(document.querySelector('meta[property="og:url"]')).toHaveAttribute("content", `https://dnaclub.com.ua${path}`);
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });

  it.each([...pages.map(([path]) => path), "/nope", "/game-systems/dnd"])(
    "%s never puts a link, button or form control inside another — the keyboard would stop twice there",
    async (path) => {
      mockApi({ ...quiet, "GET /game-systems/dnd": { system: { systemId: "d", slug: "dnd", name: "D&D", description: "", displayIndex: 0, aliases: [], sessionCount: 1 }, averageScore: null, gameMasters: [], games: [] } });
      await renderApp(path);
      await screen.findByRole("heading", { level: 1 });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(document.querySelectorAll("a a, a button, button a, button button, a input, button input, a select")).toHaveLength(0);
    }
  );

  it("gives every page a different title", async () => {
    const titles = new Set<string>();
    for (const [path] of pages) {
      mockApi(quiet);
      const view = await renderApp(path);
      await screen.findByRole("heading", { level: 1 });
      titles.add(document.title);
      view.unmount();
    }
    expect(titles.size).toBe(pages.length);
  });
});

describe("an address the site does not have", () => {
  it("shows a not-found page that search engines are told to skip", async () => {
    mockApi(quiet);
    await renderApp("/isl_dienay.php");

    expect(await screen.findByRole("heading", { level: 1, name: "Сторінку не знайдено" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "На головну" })).toHaveAttribute("href", "/");
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex");
    expect(document.title.length).toBeLessThanOrEqual(60);
  });

  it("also catches an unknown address under a real section", async () => {
    mockApi(quiet);
    await renderApp("/game-systems/dnd/extra/segments");
    expect(await screen.findByRole("heading", { level: 1, name: "Сторінку не знайдено" })).toBeInTheDocument();
  });

  it("lifts the noindex again once the visitor moves on to a real page", async () => {
    mockApi(quiet);
    await renderApp("/nope");
    await screen.findByRole("heading", { level: 1, name: "Сторінку не знайдено" });
    screen.getAllByRole("link", { name: "Про нас" })[0].click();
    await screen.findByRole("heading", { level: 1, name: "Про нас" });
    await waitFor(() => expect(document.querySelector('meta[name="robots"]')).toBeNull());
  });
});

describe("pages that need an account", () => {
  it("sends a visitor who is not signed in to the login page", async () => {
    mockApi(quiet);
    await renderApp("/profile");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/login"));
    expect(await screen.findByRole("heading", { level: 1, name: /Увійдіть/ })).toBeInTheDocument();
  });

  it("sends a visitor who is not signed in away from the admin dashboard too", async () => {
    mockApi(quiet);
    await renderApp("/admin");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/login"));
  });

  it("sends a signed-in member who is not an admin back to the home page", async () => {
    mockApi({ ...quiet, ...loginAs({ userId: "4242" }) });
    await renderApp("/admin");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/));
  });

  it("shows a member their own profile", async () => {
    mockApi({ ...quiet, ...loginAs({ userId: "4242", firstName: "Олена" }) });
    await renderApp("/profile");
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/profile");
  });

  it("drops a stored session the API no longer accepts", async () => {
    mockApi({ ...quiet, "GET /me": () => fail(401, "Invalid or expired session") });
    localStorage.setItem("ttrpg_session_token", "stale-token");
    await renderApp("/profile");

    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/login"));
    expect(localStorage.getItem("ttrpg_session_token")).toBeNull();
  });

  it.each([
    ["/login", /Увійдіть/, "Вхід — Dice & Adventures Club"],
    ["/profile", null, "Мій профіль — Dice & Adventures Club"],
  ])("%s has a title of its own, and stays out of search results", async (path, heading, title) => {
    mockApi({ ...quiet, ...loginAs({ userId: "4242" }) });
    // arrive from another page, as a visitor clicking through would — its title must not linger
    document.title = "Приєднатися до клубу — Dice & Adventures Club";
    await renderApp(path);
    await screen.findByRole("heading", { level: 1, ...(heading ? { name: heading } : {}) });

    await waitFor(() => expect(document.title).toBe(title));
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex");
    expect(canonical()).toBe(`https://dnaclub.com.ua${path}`);
  });
});

describe("the Telegram Mini App route", () => {
  it("leaves out the site's header and footer", async () => {
    mockApi(quiet);
    await renderApp("/telegram");
    expect(await screen.findByText(/Відкрийте це через бота клубу в Telegram/)).toBeInTheDocument();
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
  });

  it("explains itself when opened in an ordinary browser", async () => {
    mockApi(quiet);
    await renderApp("/telegram/leaderboard");
    expect(await screen.findByText(/Відкрийте це через бота клубу в Telegram/)).toBeInTheDocument();
  });

  it("waits for the Telegram SDK before deciding, once it is loading", async () => {
    mockApi(quiet);
    let sdkLoaded!: () => void;
    window.telegramSdkReady = new Promise<void>((resolve) => (sdkLoaded = resolve));
    await renderApp("/telegram");

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(/Відкрийте це через бота клубу в Telegram/)).not.toBeInTheDocument();

    sdkLoaded();
    expect(await screen.findByText(/Відкрийте це через бота клубу в Telegram/)).toBeInTheDocument();
  });
});
