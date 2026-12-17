import { describe, expect, it } from "vitest";
import { scanAll } from "../src/lib/dynamo";
import { nicknameFor } from "../src/lib/nicknames";
import { formatTelegramDisplayName } from "../src/lib/telegramAuth";
import { user } from "./data";
import { useBackendFakes } from "./harness";

const { db } = useBackendFakes();

describe("nicknameFor", () => {
  it("looks like 'Adjective Noun'", () => {
    expect(nicknameFor("491747025")).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  });

  it("is stable: the same person is the same nickname everywhere, every time", () => {
    expect(nicknameFor("491747025")).toBe(nicknameFor("491747025"));
  });

  it("does not depend on the id's type — the game log passes a number as a string, comments pass a string", () => {
    expect(nicknameFor(String(4242))).toBe(nicknameFor("4242"));
  });

  it("copes with odd input", () => {
    expect(nicknameFor("")).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(nicknameFor("9".repeat(500))).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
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
