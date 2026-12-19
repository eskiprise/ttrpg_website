import { describe, expect, it } from "vitest";
import { gm, user } from "./data";
import { call, tokenFor, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

describe("GET /game-masters (public)", () => {
  it("lists only users with the game-master role", async () => {
    db.seed("users", gm(111, { firstName: "Марія" }), user(222), gm(333, { firstName: "Петро" }));
    const res = await call("GET /game-masters");
    expect(res.status).toBe(200);
    expect(res.body.gameMasters.map((g: { firstName: string }) => g.firstName).sort()).toEqual(["Марія", "Петро"]);
  });

  it("exposes only the public fields — no contact details, roles or timestamps", async () => {
    db.seed("users", gm(111, { telegramOrViberContact: "@private", profilePictureUrl: "https://cdn.example/a.jpg" }));
    const [master] = (await call("GET /game-masters")).body.gameMasters;
    expect(Object.keys(master).sort()).toEqual(["bio", "firstName", "lastName", "profilePictureUrl", "userId"]);
    expect(JSON.stringify(master)).not.toContain("@private");
  });

  it("fills in a missing bio and picture", async () => {
    db.seed("users", gm(111, { bio: undefined }));
    const [master] = (await call("GET /game-masters")).body.gameMasters;
    expect(master).toMatchObject({ bio: "", profilePictureUrl: null });
  });
});

describe("GET /game-masters/{userId}", () => {
  const detail = (userId: string) => call("GET /game-masters/{userId}", { params: { userId } });

  it("returns a game master's public profile", async () => {
    db.seed("users", gm(111, { firstName: "Марія", bio: "Веду Delta Green" }));
    const res = await detail("111");
    expect(res.status).toBe(200);
    expect(res.body.gameMaster).toMatchObject({ userId: "111", firstName: "Марія", bio: "Веду Delta Green" });
  });

  it("does not reveal that a plain player has an account", async () => {
    db.seed("users", user(222));
    expect((await detail("222")).status).toBe(404);
  });

  it("404s an unknown user", async () => {
    expect((await detail("404")).status).toBe(404);
  });
});

describe("GET /members", () => {
  it("is for logged-in members only", async () => {
    expect((await call("GET /members")).status).toBe(401);
  });

  it("lists everyone, with names and roles but never contact details or bios", async () => {
    db.seed("users", gm(111, { telegramOrViberContact: "@private", bio: "секрет" }), user(222));
    const res = await call("GET /members", { token: await tokenFor(300) });

    expect(res.status).toBe(200);
    expect(res.body.members).toHaveLength(2);
    for (const member of res.body.members) {
      expect(Object.keys(member).every((key) => ["userId", "firstName", "lastName", "profilePictureUrl", "roles"].includes(key))).toBe(true);
    }
    expect(JSON.stringify(res.body)).not.toMatch(/@private|секрет/);
  });
});
