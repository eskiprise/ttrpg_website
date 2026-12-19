import { describe, expect, it, vi } from "vitest";
import { comment, poll, user, vote } from "./data";
import { ADMIN_ID, CLUB_CHAT_ID, adminToken, call, freshApi, invoke, tokenFor, useBackendFakes } from "./harness";

const { db, telegram } = useBackendFakes();

const ME = 4242;
const me = (token: string) => call("GET /me", { token });
const MINUTE = 60 * 1000;

/** Sets the clock; only Date is faked, so nothing else waits on a timer. */
function clock(start = "2026-12-01T12:00:00Z") {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(start));
  return (afterMs: number) => vi.setSystemTime(new Date(new Date(start).getTime() + afterMs));
}

describe("a session ends when its owner leaves the club chat", () => {
  it("keeps working while they are still in it", async () => {
    db.seed("users", user(ME));
    const token = await tokenFor(ME);
    expect((await me(token)).status).toBe(200);
  });

  it("stops working once they have left", async () => {
    db.seed("users", user(ME));
    const token = await tokenFor(ME);
    telegram.members.delete(ME);

    const res = await me(token);

    expect(res.status).toBe(401);
    expect(res.body.error).toBe("You are no longer in the club chat");
  });

  it.each(["left", "kicked"])("treats a member who is '%s' as gone", async (status) => {
    db.seed("users", user(ME));
    const token = await tokenFor(ME);
    telegram.addMember(ME, status);
    expect((await me(token)).status).toBe(401);
  });

  it.each(["member", "administrator", "creator", "restricted"])("keeps a member who is '%s'", async (status) => {
    db.seed("users", user(ME));
    const token = await tokenFor(ME);
    telegram.addMember(ME, status);
    expect((await me(token)).status).toBe(200);
  });

  it("applies to everything a login unlocks, not just /me", async () => {
    db.seed("users", user(ME));
    db.seed("rating_polls", poll("p1"));
    const token = await tokenFor(ME);
    telegram.members.delete(ME);

    expect((await call("GET /members", { token })).status).toBe(401);
    expect((await call("PATCH /me/profile", { token, body: { bio: "x" } })).status).toBe(401);
    expect((await call("POST /game-log/{pollId}/comments", { token, params: { pollId: "p1" }, body: { text: "Привіт" } })).status).toBe(401);
    expect(db.rows("game_comments")).toEqual([]);
  });

  it("makes the public pages treat them as a guest again, not as a member", async () => {
    db.seed("rating_polls", poll("p1"));
    db.seed("rating_votes", vote("p1", 501, 8, { firstName: "Олена", lastName: "Перша" }));
    db.seed("game_comments", comment("p1", "c1", { displayName: "Олена Коментатор" }));
    const token = await tokenFor(ME);

    const asMember = await call("GET /game-log/{pollId}", { params: { pollId: "p1" }, token });
    expect(asMember.body.game.voters[0].displayName).toBe("Олена Перша");

    telegram.members.delete(ME);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 11 * MINUTE); // past the cached "yes"

    const asLeaver = await call("GET /game-log/{pollId}", { params: { pollId: "p1" }, token });
    expect(asLeaver.status).toBe(200); // the page itself still opens
    expect(JSON.stringify(asLeaver.body)).not.toContain("Олена");
    const comments = await call("GET /game-log/{pollId}/comments", { params: { pollId: "p1" }, token });
    expect(JSON.stringify(comments.body)).not.toContain("Олена");
  });

  it("is a question for Telegram about this member and this chat", async () => {
    db.seed("users", user(ME));
    await me(await tokenFor(ME));
    expect(telegram.callsTo("getChatMember")).toEqual([
      { method: "getChatMember", payload: { chat_id: CLUB_CHAT_ID, user_id: ME } },
    ]);
  });
});

describe("how often Telegram is asked", () => {
  it("once per member per ten minutes, however many requests they make", async () => {
    db.seed("users", user(ME));
    const at = clock();
    const token = await tokenFor(ME);

    for (const offset of [0, 1, 4, 9]) {
      at(offset * MINUTE);
      expect((await me(token)).status).toBe(200);
    }
    expect(telegram.callsTo("getChatMember")).toHaveLength(1);
  });

  it("notices after ten minutes that they left", async () => {
    db.seed("users", user(ME));
    const at = clock();
    const token = await tokenFor(ME);
    expect((await me(token)).status).toBe(200);

    telegram.members.delete(ME);
    at(5 * MINUTE);
    expect((await me(token)).status).toBe(200); // still the remembered answer
    at(10 * MINUTE + 1);
    expect((await me(token)).status).toBe(401);
    expect(telegram.callsTo("getChatMember")).toHaveLength(2);
  });

  it("lets them back in when they rejoin", async () => {
    db.seed("users", user(ME));
    const at = clock();
    const token = await tokenFor(ME);
    telegram.members.delete(ME);
    expect((await me(token)).status).toBe(401);

    telegram.addMember(ME);
    at(10 * MINUTE + 1);
    expect((await me(token)).status).toBe(200);
  });

  it("remembers each member separately", async () => {
    db.seed("users", user(ME), user(5555));
    const stays = await tokenFor(ME);
    const leaves = await tokenFor(5555);
    telegram.members.delete(5555);

    expect((await me(stays)).status).toBe(200);
    expect((await me(leaves)).status).toBe(401);
  });
});

describe("exceptions", () => {
  it("never asks about an admin, and lets them in whether or not they are in the chat", async () => {
    db.seed("users", user(ADMIN_ID));
    const token = await adminToken();
    telegram.members.delete(ADMIN_ID);

    expect((await me(token)).status).toBe(200);
    expect(telegram.callsTo("getChatMember")).toEqual([]);
  });

  it("does not log everyone out when Telegram cannot be asked", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.seed("users", user(ME));
    const token = await tokenFor(ME);
    telegram.chatMissing = true; // every Bot API call fails

    expect((await me(token)).status).toBe(200);
    expect(log).toHaveBeenCalled();
  });

  it("leaves Telegram alone for a minute after a failure, then tries again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.seed("users", user(ME));
    const at = clock();
    const token = await tokenFor(ME);
    telegram.chatMissing = true;

    await me(token);
    at(30 * 1000);
    await me(token);
    expect(telegram.callsTo("getChatMember")).toHaveLength(1); // no hammering a struggling API

    telegram.chatMissing = false;
    telegram.members.delete(ME);
    at(61 * 1000);
    expect((await me(token)).status).toBe(401); // it asked again, and got a real answer
  });

  it("does not apply to dev-login sessions, whose users were never in the chat", async () => {
    const api = await freshApi({ DEV_LOGIN_SECRET: "dev-secret" }, db);
    const login = await invoke(api, "POST /auth/dev-login", { body: { secret: "dev-secret", id: 7, firstName: "Дев" } });
    expect(login.status).toBe(200);

    expect((await invoke(api, "GET /me", { token: login.body.token })).status).toBe(200);
    expect(telegram.callsTo("getChatMember")).toEqual([]);
  });

  it("does not let a client add the dev exemption to its own token", async () => {
    const [header, , signature] = (await tokenFor(ME, "X", { inChat: false })).split(".");
    const now = Math.floor(Date.now() / 1000);
    const forged = Buffer.from(JSON.stringify({ sub: String(ME), name: "X", iat: now, exp: now + 3600, dev: true })).toString("base64url");
    db.seed("users", user(ME));
    expect((await me(`${header}.${forged}.${signature}`)).status).toBe(401); // the signature no longer fits
  });
});
