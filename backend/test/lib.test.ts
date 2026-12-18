import { describe, expect, it } from "vitest";
import { scanAll } from "../src/lib/dynamo";
import { NICKNAME_COUNT, createNicknamer, getNicknamer } from "../src/lib/nicknames";
import { formatTelegramDisplayName } from "../src/lib/telegramAuth";
import { user } from "./data";
import { useBackendFakes } from "./harness";

const { db } = useBackendFakes();

describe("nicknames", () => {
  const SHAPE = /^[A-Z][a-z]+ [A-Z][a-z]+$/;
  const KEY = "test key";

  it("look like 'Adjective Noun'", () => {
    expect(createNicknamer(KEY)("491747025")).toMatch(SHAPE);
  });

  it("are stable: the same person reads the same everywhere, every time", () => {
    const nickname = createNicknamer(KEY);
    expect(nickname("491747025")).toBe(nickname("491747025"));
  });

  it("do not depend on the id's type — the game log passes a number, comments a string", () => {
    const nickname = createNicknamer(KEY);
    expect(nickname(4242)).toBe(nickname("4242"));
  });

  it("copes with odd input", () => {
    const nickname = createNicknamer(KEY);
    expect(nickname("")).toMatch(SHAPE);
    expect(nickname("9".repeat(500))).toMatch(SHAPE);
  });

  it("cannot be worked out from the id alone: a different key gives different nicknames", () => {
    const ids = Array.from({ length: 40 }, (_, i) => String(491_747_000 + i));
    const a = createNicknamer("key A");
    const b = createNicknamer("key B");
    const same = ids.filter((id) => a(id) === b(id)).length;
    expect(same).toBeLessThanOrEqual(2); // chance alone gives 40/4096 ≈ 0.01 per id
  });

  it("come from a space of at least 4096, so two players at one table rarely share one", () => {
    expect(NICKNAME_COUNT).toBeGreaterThanOrEqual(4096);
    const nickname = createNicknamer(KEY);
    const distinct = new Set(Array.from({ length: 60 }, (_, i) => nickname(i + 1000)));
    expect(distinct.size).toBeGreaterThanOrEqual(56); // 60 members: a collision or two is expected, a pile is not
  });

  it("spread over the whole word list", () => {
    const nickname = createNicknamer(KEY);
    const nouns = new Set(Array.from({ length: 2000 }, (_, i) => nickname(i).split(" ")[1]));
    const adjectives = new Set(Array.from({ length: 2000 }, (_, i) => nickname(i).split(" ")[0]));
    expect(nouns.size).toBeGreaterThanOrEqual(60);
    expect(adjectives.size).toBeGreaterThanOrEqual(60);
  });

  it("are the club's own: derived from the bot token, so they match across Lambdas and restarts", async () => {
    const first = await getNicknamer();
    expect(first("4242")).toBe((await getNicknamer())("4242"));
    expect(first("4242")).toMatch(SHAPE);
  });
});

describe("formatTelegramDisplayName", () => {
  it("uses first and last name when there is a last name", () => {
    expect(formatTelegramDisplayName({ firstName: "Олена", lastName: "Гравчиня", username: "olena" })).toBe("Олена Гравчиня");
  });

  it("falls back to first name and @username", () => {
    expect(formatTelegramDisplayName({ firstName: "Іван", username: "ivan" })).toBe("Іван (@ivan)");
    expect(formatTelegramDisplayName({ firstName: "Іван", lastName: "", username: "ivan" })).toBe("Іван (@ivan)");
  });

  it("falls back to the first name alone", () => {
    expect(formatTelegramDisplayName({ firstName: "Іван" })).toBe("Іван");
  });
});

describe("scanAll", () => {
  it("follows LastEvaluatedKey until the table is exhausted", async () => {
    db.seed("users", ...Array.from({ length: 5 }, (_, i) => user(i + 1)));
    db.pageSize = 2;

    const items = await scanAll<{ userId: string }>("users");

    expect(items.map((u) => u.userId)).toEqual(["1", "2", "3", "4", "5"]);
    expect(db.count("Scan", "users")).toBe(3);
  });

  it("returns an empty list for an empty table", async () => {
    expect(await scanAll("users")).toEqual([]);
  });
});
