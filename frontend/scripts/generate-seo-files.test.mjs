import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The script reads its API address when it is first imported.
async function load() {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://api.test");
  return import("./generate-seo-files.mjs");
}

const json = (body) => new Response(JSON.stringify(body), { status: 200 });

describe("generate-seo-files helpers", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("systemPath", () => {
    it("uses the readable slug", async () => {
      const { systemPath } = await load();
      expect(systemPath({ systemId: "abc", slug: "dnd" })).toBe("/game-systems/dnd");
    });

    it("falls back to the id if the API sent no slug", async () => {
      const { systemPath } = await load();
      expect(systemPath({ systemId: "abc" })).toBe("/game-systems/abc");
    });
  });

  describe("sitePaths — the pages in the sitemap, which are also the pages that get prerendered", () => {
    it("lists the fixed pages, then every game master and system", async () => {
      const { sitePaths, STATIC_PATHS } = await load();
      const paths = sitePaths({
        gameMasters: [{ userId: "111" }, { userId: "222" }],
        systems: [{ systemId: "a", slug: "dnd" }, { systemId: "b" }],
      });

      expect(paths.slice(0, STATIC_PATHS.length)).toEqual(STATIC_PATHS);
      expect(paths.slice(STATIC_PATHS.length)).toEqual([
        "/game-masters/111",
        "/game-masters/222",
        "/game-systems/dnd",
        "/game-systems/b",
      ]);
    });

    it("keeps the one-off game pages out — hundreds of them would only dilute the crawl", async () => {
      const { STATIC_PATHS } = await load();
      expect(STATIC_PATHS).not.toContain("/game-log/{pollId}");
      expect(STATIC_PATHS.some((p) => p.startsWith("/game-log/"))).toBe(false);
      expect(STATIC_PATHS).toContain("/game-log");
    });

    it("never includes pages that need an account", async () => {
      const { STATIC_PATHS } = await load();
      for (const path of ["/admin", "/profile", "/login", "/telegram"]) expect(STATIC_PATHS).not.toContain(path);
    });
  });

  describe("fetchSiteData", () => {
    it("fetches game masters and systems from the API", async () => {
      const fetchMock = vi.fn(async (url) =>
        String(url).endsWith("/game-masters") ? json({ gameMasters: [{ userId: "1" }] }) : json({ systems: [{ systemId: "a", slug: "dnd" }] })
      );
      vi.stubGlobal("fetch", fetchMock);
      const { fetchSiteData } = await load();

      expect(await fetchSiteData()).toEqual({ gameMasters: [{ userId: "1" }], systems: [{ systemId: "a", slug: "dnd" }] });
      expect(fetchMock.mock.calls.map(([url]) => String(url)).sort()).toEqual(["http://api.test/game-masters", "http://api.test/game-systems"]);
    });

    it("never fails the build: a broken endpoint only costs its own part", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url) => (String(url).endsWith("/game-masters") ? new Response("", { status: 500 }) : json({ systems: [{ systemId: "a", slug: "dnd" }] })))
      );
      const { fetchSiteData } = await load();

      expect(await fetchSiteData()).toEqual({ gameMasters: [], systems: [{ systemId: "a", slug: "dnd" }] });
    });

    it("still gives the fixed pages when the API is entirely unreachable", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
      const { fetchSiteData, sitePaths, STATIC_PATHS } = await load();

      const data = await fetchSiteData();

      expect(data).toEqual({ gameMasters: [], systems: [] });
      expect(sitePaths(data)).toEqual(STATIC_PATHS);
    });
  });
});
