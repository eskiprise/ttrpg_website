import { describe, expect, it } from "vitest";
import type { SignupRequest, User } from "@ttrpg-club/shared";
import { signup, user } from "./data";
import { adminToken, call, tokenFor, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

describe("GET /admin/users", () => {
  it("gives an admin every user in full, contact details included", async () => {
    db.seed("users", user(111, { telegramOrViberContact: "@olena" }), user(222));
    const res = await call("GET /admin/users", { token: await adminToken() });
    expect(res.body.users).toHaveLength(2);
    expect(JSON.stringify(res.body)).toContain("@olena");
  });
});

describe("PATCH /admin/users/{userId}/roles", () => {
  const setRoles = (userId: string, body: unknown, token?: string) =>
    call("PATCH /admin/users/{userId}/roles", { params: { userId }, body, token });
  const stored = (userId: string) => db.row<User>("users", { userId });

  it("is for admins only", async () => {
    db.seed("users", user(111));
    expect((await setRoles("111", { roles: ["dm"] })).status).toBe(401);
    expect((await setRoles("111", { roles: ["dm"] }, await tokenFor(300))).status).toBe(403);
    expect(stored("111")?.roles).toEqual(["player"]);
  });

  it("replaces the roles and keeps everything else about the user", async () => {
    db.seed("users", user(111, { bio: "Біо", firstName: "Марія" }));
    const res = await setRoles("111", { roles: ["player", "dm"] }, await adminToken());
    expect(res.status).toBe(200);
    expect(stored("111")).toMatchObject({ roles: ["player", "dm"], bio: "Біо", firstName: "Марія" });
  });

  it("can make someone the treasurer — and take that away again", async () => {
    db.seed("users", user(111));
    await setRoles("111", { roles: ["player", "treasurer"] }, await adminToken());
    expect(stored("111")?.roles).toEqual(["player", "treasurer"]);
    await setRoles("111", { roles: ["player"] }, await adminToken());
    expect(stored("111")?.roles).toEqual(["player"]);
  });

  it("makes someone appear on the public game masters page", async () => {
    db.seed("users", user(111));
    expect((await call("GET /game-masters")).body.gameMasters).toEqual([]);
    await setRoles("111", { roles: ["player", "dm"] }, await adminToken());
    expect((await call("GET /game-masters")).body.gameMasters).toHaveLength(1);
  });

  it.each([["dm"], [["boss"]], [["player", "owner"]], [undefined]])("rejects roles=%j", async (roles) => {
    db.seed("users", user(111));
    const res = await setRoles("111", { roles }, await adminToken());
    expect(res.status).toBe(400);
    expect(stored("111")?.roles).toEqual(["player"]);
  });

  it("404s an unknown user", async () => {
    expect((await setRoles("404", { roles: ["dm"] }, await adminToken())).status).toBe(404);
  });
});

describe("signup requests", () => {
  const list = (token?: string) => call("GET /admin/signup-requests", { token });
  const ack = (requestId: string, token?: string) =>
    call("POST /admin/signup-requests/{requestId}/acknowledge", { params: { requestId }, token });
  const stored = (requestId: string) => db.row<SignupRequest>("signup_requests", { requestId });

  it("lists only the pending ones, for admins only", async () => {
    db.seed("signup_requests", signup("r1"), signup("r2", { status: "ACKNOWLEDGED" }), signup("r3"));
    expect((await list()).status).toBe(401);
    expect((await list(await tokenFor(300))).status).toBe(403);

    const res = await list(await adminToken());
    expect(res.body.requests.map((r: SignupRequest) => r.requestId).sort()).toEqual(["r1", "r3"]);
  });

  it("marks a request as handled, recording who and when", async () => {
    db.seed("signup_requests", signup("r1"));

    const res = await ack("r1", await adminToken());

    expect(res.status).toBe(200);
    expect(stored("r1")).toMatchObject({ status: "ACKNOWLEDGED", acknowledgedBy: "Admin Adminovych" });
    expect(Date.parse(stored("r1")!.acknowledgedAt!)).not.toBeNaN();
    expect((await list(await adminToken())).body.requests).toEqual([]);
  });

  it("is for admins only", async () => {
    db.seed("signup_requests", signup("r1"));
    expect((await ack("r1")).status).toBe(401);
    expect((await ack("r1", await tokenFor(300))).status).toBe(403);
    expect(stored("r1")?.status).toBe("PENDING");
  });

  it("answers 409 for a request that is unknown or already handled", async () => {
    db.seed("signup_requests", signup("r1", { status: "ACKNOWLEDGED" }));
    expect((await ack("r1", await adminToken())).status).toBe(409);
    expect((await ack("nope", await adminToken())).status).toBe(409);
  });

  it("lets only one of two simultaneous admins win", async () => {
    db.seed("signup_requests", signup("r1"));
    const [a, b] = [await adminToken(), await adminToken()];

    const results = await Promise.all([ack("r1", a), ack("r1", b)]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(stored("r1")?.status).toBe("ACKNOWLEDGED");
  });
});

describe("GET /me — the site settings an admin's dashboard needs", () => {
  it("tells an admin the current anonymize setting — on by default, off once switched off", async () => {
    db.seed("users", user(999));
    const token = await adminToken();
    expect((await call("GET /me", { token })).body.settings).toEqual({ anonymizeLoggedOutView: true });

    await call("PATCH /admin/settings/anonymize-toggle", { body: { anonymizeLoggedOutView: false }, token });
    expect((await call("GET /me", { token })).body.settings).toEqual({ anonymizeLoggedOutView: false });

    await call("PATCH /admin/settings/anonymize-toggle", { body: { anonymizeLoggedOutView: true }, token });
    expect((await call("GET /me", { token })).body.settings).toEqual({ anonymizeLoggedOutView: true });
  });

  it("keeps the settings to itself for everyone else", async () => {
    db.seed("users", user(300));
    const res = await call("GET /me", { token: await tokenFor(300) });
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("settings");
  });
});

describe("PATCH /admin/settings/anonymize-toggle", () => {
  const toggle = (body: unknown, token?: string) => call("PATCH /admin/settings/anonymize-toggle", { body, token });

  it("is for admins only", async () => {
    expect((await toggle({ anonymizeLoggedOutView: false })).status).toBe(401);
    expect((await toggle({ anonymizeLoggedOutView: false }, await tokenFor(300))).status).toBe(403);
    expect(db.rows("settings")).toEqual([]);
  });

  it("needs a real boolean", async () => {
    const token = await adminToken();
    for (const value of ["false", 0, null, undefined]) {
      expect((await toggle({ anonymizeLoggedOutView: value }, token)).status).toBe(400);
    }
  });

  it("is on by default, and turning it off shows guests real names", async () => {
    db.seed("game_comments", { commentId: "01A", pollId: "p1", userId: "222", displayName: "Олена Коментатор", text: "Привіт", createdAt: "2026-09-02T09:00:00.000Z" });
    const guestSees = async () => (await call("GET /game-log/{pollId}/comments", { params: { pollId: "p1" } })).body.comments[0].displayName;

    expect(await guestSees()).not.toBe("Олена Коментатор");

    expect((await toggle({ anonymizeLoggedOutView: false }, await adminToken())).body).toEqual({ anonymizeLoggedOutView: false });
    expect(await guestSees()).toBe("Олена Коментатор");

    await toggle({ anonymizeLoggedOutView: true }, await adminToken());
    expect(await guestSees()).not.toBe("Олена Коментатор");
  });
});
