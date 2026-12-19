import { describe, expect, it } from "vitest";
import { assertSane, staleAssetKeys } from "./prune-assets.mjs";

const NOW = new Date("2026-12-20T12:00:00Z");
const daysAgo = (n) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const object = (Key, age) => ({ Key, LastModified: daysAgo(age) });

describe("staleAssetKeys — which old build files may go", () => {
  const stale = (remote, current = []) => staleAssetKeys({ remote, current: new Set(current), now: NOW, maxAgeDays: 30 });

  it("lists a file that is neither in this build nor recent", () => {
    expect(stale([object("assets/index-OLD.js", 45)], ["index-NEW.js"])).toEqual(["assets/index-OLD.js"]);
  });

  it("keeps everything in the current build, however old its timestamp", () => {
    expect(stale([object("assets/index-NEW.js", 400)], ["index-NEW.js"])).toEqual([]);
  });

  it("keeps recent files that aren't in the build — an open tab may still want them", () => {
    expect(stale([object("assets/index-PREV.js", 3), object("assets/chunk-PREV.js", 29)], ["index-NEW.js"])).toEqual([]);
  });

  it("goes by the cutoff: just over 30 days is stale, just under is not", () => {
    const keys = stale([object("assets/a.js", 31), object("assets/b.js", 30.01), object("assets/c.js", 29.99)], ["x.js"]);
    expect(keys).toEqual(["assets/a.js", "assets/b.js"]);
  });

  it("never touches anything outside assets/", () => {
    const remote = [
      object("index.html", 900),
      object("robots.txt", 900),
      object("favicon.png", 900),
      object("_pre/index.html", 900),
      object("_pre/game-systems/dnd.html", 900),
      object("og-image.jpg", 900),
      object("assets-backup/x.js", 900), // a sibling folder that merely starts the same way
    ];
    expect(stale(remote, ["x.js"])).toEqual([]);
  });

  it("ignores the folder placeholder itself", () => {
    expect(stale([object("assets/", 900)], ["x.js"])).toEqual([]);
  });

  it("handles a mixed bucket", () => {
    const remote = [
      object("assets/index-NEW.js", 0),
      object("assets/index-NEW.css", 0),
      object("assets/index-A.js", 12),
      object("assets/index-B.js", 40),
      object("assets/Admin-OLD.js", 90),
      object("index.html", 0),
    ];
    expect(stale(remote, ["index-NEW.js", "index-NEW.css"])).toEqual(["assets/index-B.js", "assets/Admin-OLD.js"]);
  });

  it("is empty for an empty bucket", () => {
    expect(stale([], ["x.js"])).toEqual([]);
  });
});

describe("assertSane — the brakes", () => {
  it("refuses when the local build has no assets, which would make every remote file look stale", () => {
    expect(() => assertSane({ current: new Set(), remoteAssetCount: 50, staleCount: 50 })).toThrow(/empty/);
  });

  it("refuses to delete nearly everything", () => {
    expect(() => assertSane({ current: new Set(["a.js"]), remoteAssetCount: 100, staleCount: 95 })).toThrow(/not housekeeping/);
  });

  it("lets an ordinary prune through", () => {
    expect(() => assertSane({ current: new Set(["a.js"]), remoteAssetCount: 100, staleCount: 40 })).not.toThrow();
    expect(() => assertSane({ current: new Set(["a.js"]), remoteAssetCount: 100, staleCount: 0 })).not.toThrow();
  });

  it("does not make a fuss over a tiny bucket", () => {
    expect(() => assertSane({ current: new Set(["a.js"]), remoteAssetCount: 5, staleCount: 5 })).not.toThrow();
  });
});
