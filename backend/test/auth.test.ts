import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@ttrpg-club/shared";
import { user } from "./data";
import {
  ADMIN_ID,
  TEST_BOT_TOKEN,
  adminToken,
  call,
  freshApi,
  invoke,
  signedInitData,
  signedLoginPayload,
  tokenFor,
  useBackendFakes,
} from "./harness";

const { db, telegram } = useBackendFakes();

const OLENA = { id: 4242, first_name: "Олена", last_name: "Гравчиня", username: "olena" };

describe("POST /auth/telegram — website login", () => {
  it("signs a club-chat member in and creates their account", async () => {
    telegram.addMember(OLENA.id);

    const res = await call("POST /auth/telegram", { body: signedLoginPayload(OLENA) });

    expect(res.status).toBe(200);
    expect(res.body.isAdmin).toBe(false);
    expect(res.body.user).toMatchObject({
      userId: "4242",
      firstName: "Олена",
      lastName: "Гравчиня",
      roles: ["player"],
      telegramOrViberContact: "@olena",
    });
    expect(db.row<User>("users", { userId: "4242" })).toBeDefined();

    // The token it returns is a working session.
    const me = await call("GET /me", { token: res.body.token });
    expect(me.status).toBe(200);
    expect(me.body.user.userId).toBe("4242");
  });

  it("leaves an existing profile alone on later logins", async () => {
    telegram.addMember(OLENA.id);
    db.seed("users", user(OLENA.id, { firstName: "Стара", bio: "Моя біографія", roles: ["player", "dm"] }));

    const res = await call("POST /auth/telegram", { body: signedLoginPayload({ ...OLENA, first_name: "Нова" }) });

    expect(res.status).toBe(200);
    expect(db.row<User>("users", { userId: "4242" })).toMatchObject({
      firstName: "Стара",
      bio: "Моя біографія",
      roles: ["player", "dm"],
    });
  });

  it("rejects a payload whose signature is wrong", async () => {
    telegram.addMember(OLENA.id);
    const res = await call("POST /auth/telegram", { body: { ...signedLoginPayload(OLENA), hash: "00".repeat(32) } });
    expect(res.status).toBe(401);
  });

  it("rejects a payload that was altered after signing", async () => {
    telegram.addMember(OLENA.id);
    telegram.addMember(ADMIN_ID);
    const forged = { ...signedLoginPayload(OLENA), id: ADMIN_ID };
    const res = await call("POST /auth/telegram", { body: forged });
    expect(res.status).toBe(401);
  });

  it("rejects a payload with no hash", async () => {
    const { hash: _hash, ...unsigned } = signedLoginPayload(OLENA);
    const res = await call("POST /auth/telegram", { body: unsigned });
    expect(res.status).toBe(401);
  });

  it("rejects a payload older than an hour", async () => {
    telegram.addMember(OLENA.id);
    const twoHoursAgo = Math.floor(Date.now() / 1000) - 7200;
    const res = await call("POST /auth/telegram", { body: signedLoginPayload(OLENA, twoHoursAgo) });
    expect(res.status).toBe(401);
  });

  it("turns away someone who is not in the club chat, without creating an account", async () => {
    const res = await call("POST /auth/telegram", { body: signedLoginPayload(OLENA) });
    expect(res.status).toBe(403);
    expect(db.rows("users")).toEqual([]);
  });

  it("turns away someone who left the club chat", async () => {
    telegram.addMember(OLENA.id, "left");
    const res = await call("POST /auth/telegram", { body: signedLoginPayload(OLENA) });
    expect(res.status).toBe(403);
  });

  it("lets a restricted member in — they are still in the group", async () => {
    telegram.addMember(OLENA.id, "restricted");
    const res = await call("POST /auth/telegram", { body: signedLoginPayload(OLENA) });
    expect(res.status).toBe(200);
  });

  it("lets an admin in without a chat membership check", async () => {
    const res = await call("POST /auth/telegram", {
      body: signedLoginPayload({ id: ADMIN_ID, first_name: "Адмін" }),
    });
    expect(res.status).toBe(200);
    expect(res.body.isAdmin).toBe(true);
    expect(telegram.callsTo("getChatMember")).toHaveLength(0);
  });

  it("reports a Telegram configuration fault as 502, not as 'not a member'", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    telegram.chatMissing = true;
    const res = await call("POST /auth/telegram", { body: signedLoginPayload(OLENA) });
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("chat not found");
  });
});

describe("sessions (Authorization: Bearer …)", () => {
  it("refuses a request with no token", async () => {
    const res = await call("GET /me");
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Authentication required");
  });

  it("refuses a token that is not a session at all", async () => {
    const res = await call("GET /me", { token: "garbage" });
    expect(res.status).toBe(401);
  });

  it("refuses a token signed with a different key", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const body = Buffer.from(JSON.stringify({ sub: "4242", name: "X", iat: now, exp: now + 3600 })).toString("base64url");
    const signature = createHmac("sha256", "some other key").update(`${header}.${body}`).digest("base64url");
    const res = await call("GET /me", { token: `${header}.${body}.${signature}` });
    expect(res.status).toBe(401);
  });

  it("refuses a token whose payload was swapped for the admin's", async () => {
    db.seed("users", user(4242), user(ADMIN_ID));
    const [header, , signature] = (await tokenFor(4242)).split(".");
    const now = Math.floor(Date.now() / 1000);
    const adminBody = Buffer.from(
      JSON.stringify({ sub: String(ADMIN_ID), name: "Admin", iat: now, exp: now + 3600 })
    ).toString("base64url");
    const res = await call("GET /me", { token: `${header}.${adminBody}.${signature}` });
    expect(res.status).toBe(401);
  });

  it("refuses an expired token (sessions last 30 days)", async () => {
    db.seed("users", user(4242));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
    const token = await tokenFor(4242);

    vi.setSystemTime(new Date("2026-06-30T12:00:00Z")); // day 29: still good
    expect((await call("GET /me", { token })).status).toBe(200);

    vi.setSystemTime(new Date("2026-07-02T12:00:00Z")); // day 31
    expect((await call("GET /me", { token })).status).toBe(401);
  });

  it("works out admin status from the allowlist, not from the token", async () => {
    db.seed("users", user(4242), user(ADMIN_ID));
    const player = await call("GET /me", { token: await tokenFor(4242) });
    const admin = await call("GET /me", { token: await adminToken() });
    expect(player.body.isAdmin).toBe(false);
    expect(admin.body.isAdmin).toBe(true);
  });

  it("answers 404 when a valid session has no user row", async () => {
    const res = await call("GET /me", { token: await tokenFor(4242) });
    expect(res.status).toBe(404);
  });

  it("keeps admin routes behind the allowlist: 401 anonymous, 403 player, 200 admin", async () => {
    expect((await call("GET /admin/users")).status).toBe(401);
    expect((await call("GET /admin/users", { token: await tokenFor(4242) })).status).toBe(403);
    expect((await call("GET /admin/users", { token: await adminToken() })).status).toBe(200);
  });
});

describe("Telegram Mini App initData", () => {
  const stats = (initData?: string) => call("POST /telegram/stats", { body: { initData } });
  beforeEach(() => telegram.addMember(4242)); // a signed caller is served only if they are in the club chat (see telegram.test.ts)

  it("accepts a correctly signed initData", async () => {
    const res = await stats(signedInitData({ id: 4242, first_name: "Олена", last_name: "Гравчиня" }));
    expect(res.status).toBe(200);
    expect(res.body.stats).toMatchObject({ telegramUserId: 4242, displayName: "Олена Гравчиня" });
  });

  it("requires initData", async () => {
    expect((await stats()).status).toBe(400);
  });

  it("rejects initData that is not signed", async () => {
    const res = await stats(new URLSearchParams({ auth_date: "1", user: '{"id":1,"first_name":"x"}', hash: "00" }).toString());
    expect(res.status).toBe(401);
  });

  it("rejects initData that was altered after signing", async () => {
    const initData = signedInitData({ id: 4242, first_name: "Олена" });
    const params = new URLSearchParams(initData);
    params.set("user", JSON.stringify({ id: ADMIN_ID, first_name: "Олена" }));
    expect((await stats(params.toString())).status).toBe(401);
  });

  it("rejects initData signed with another bot's token", async () => {
    const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: '{"id":1,"first_name":"x"}' });
    const dataCheckString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
    const secret = createHmac("sha256", "WebAppData").update("999:OTHER_BOT").digest();
    params.set("hash", createHmac("sha256", secret).update(dataCheckString).digest("hex"));
    expect((await stats(params.toString())).status).toBe(401);
    expect(TEST_BOT_TOKEN).not.toBe("999:OTHER_BOT");
  });

  it("rejects initData older than 24 hours, accepts it just inside that", async () => {
    const user = { id: 4242, first_name: "Олена" };
    const now = Math.floor(Date.now() / 1000);
    expect((await stats(signedInitData(user, now - 86_400 - 60))).status).toBe(401);
    expect((await stats(signedInitData(user, now - 86_400 + 60))).status).toBe(200);
  });
});

describe("POST /auth/dev-login", () => {
  const SECRET = "dev-only-secret";
  const login = (api: Awaited<ReturnType<typeof freshApi>>, body: unknown) => invoke(api, "POST /auth/dev-login", { body });

  it("only exists when DEV_LOGIN_SECRET is configured", async () => {
    const api = await freshApi({ DEV_LOGIN_SECRET: SECRET }, db);
    const res = await login(api, { secret: SECRET, id: 7, firstName: "Дев" });
    expect(res.status).toBe(200);
  });

  it("creates the account and returns a working session", async () => {
    const api = await freshApi({ DEV_LOGIN_SECRET: SECRET }, db);
    const res = await login(api, { secret: SECRET, id: 7, firstName: "Дев", username: "dev" });
    expect(res.body.user).toMatchObject({ userId: "7", firstName: "Дев", roles: ["player"] });
    expect((await invoke(api, "GET /me", { token: res.body.token })).status).toBe(200);
  });

  it("refuses a wrong or missing secret", async () => {
    const api = await freshApi({ DEV_LOGIN_SECRET: SECRET }, db);
    expect((await login(api, { secret: "nope", id: 7, firstName: "Дев" })).status).toBe(401);
    expect((await login(api, { id: 7, firstName: "Дев" })).status).toBe(401);
    expect(db.rows("users")).toEqual([]);
  });

  it("needs an id and a first name", async () => {
    const api = await freshApi({ DEV_LOGIN_SECRET: SECRET }, db);
    expect((await login(api, { secret: SECRET, firstName: "Дев" })).status).toBe(400);
    expect((await login(api, { secret: SECRET, id: 7 })).status).toBe(400);
  });
});
