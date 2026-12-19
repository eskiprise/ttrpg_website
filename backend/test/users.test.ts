import { describe, expect, it, vi } from "vitest";
import type { User } from "@ttrpg-club/shared";
import { user } from "./data";
import { adminToken, call, signedLoginPayload, tokenFor, useBackendFakes } from "./harness";

const { db, telegram } = useBackendFakes();

const ME = 4242;
const row = () => db.row<User>("users", { userId: String(ME) })!;
const saveProfile = async (body: Record<string, unknown>) => call("PATCH /me/profile", { body, token: await tokenFor(ME) });
const setRoles = async (roles: string[]) => call("PATCH /admin/users/{userId}/roles", { params: { userId: String(ME) }, body: { roles }, token: await adminToken() });

describe("writes to a user's row don't undo each other", () => {
  it("counts each write, starting from a row that has never had a version", async () => {
    db.seed("users", user(ME));
    await saveProfile({ bio: "один" });
    expect(row().version).toBe(1);
    await saveProfile({ bio: "два" });
    expect(row().version).toBe(2);
    await setRoles(["player", "dm"]);
    expect(row().version).toBe(3);
  });

  it("keeps an admin's role change that lands between a profile save's read and its write", async () => {
    db.seed("users", user(ME, { bio: "Стара", roles: ["player"] }));
    let adminWrote = false;
    db.onBeforeSend((call) => {
      // The profile save has read the row and is about to write it: the admin gets in first.
      if (!adminWrote && call.kind === "Put" && call.table === "users") {
        adminWrote = true;
        db.seed("users", { ...row(), roles: ["player", "dm"], version: 1 });
      }
    });

    const res = await saveProfile({ bio: "Нова" });

    expect(res.status).toBe(200);
    expect(row()).toMatchObject({ bio: "Нова", roles: ["player", "dm"], version: 2 }); // both changes are there
    expect(res.body.user.roles).toEqual(["player", "dm"]);
  });

  it("keeps a profile edit that lands between an admin's read and write", async () => {
    db.seed("users", user(ME, { bio: "Стара" }));
    let userWrote = false;
    db.onBeforeSend((call) => {
      if (!userWrote && call.kind === "Put" && call.table === "users") {
        userWrote = true;
        db.seed("users", { ...row(), bio: "Змінила сама", version: 1 });
      }
    });

    await setRoles(["player", "dm"]);

    expect(row()).toMatchObject({ bio: "Змінила сама", roles: ["player", "dm"] });
  });

  it("holds when the two requests really do run together", async () => {
    db.seed("users", user(ME, { bio: "Стара", roles: ["player"] }));
    const profile = await tokenFor(ME);
    const admin = await adminToken();

    const [a, b] = await Promise.all([
      call("PATCH /me/profile", { body: { bio: "Нова" }, token: profile }),
      call("PATCH /admin/users/{userId}/roles", { params: { userId: String(ME) }, body: { roles: ["player", "dm"] }, token: admin }),
    ]);

    expect([a.status, b.status]).toEqual([200, 200]);
    expect(row()).toMatchObject({ bio: "Нова", roles: ["player", "dm"], version: 2 });
  });

  it("tries again after losing a race — each retry re-reads the row", async () => {
    db.seed("users", user(ME));
    let losses = 0;
    db.onBeforeSend((call) => {
      if (losses < 2 && call.kind === "Put" && call.table === "users") {
        losses += 1;
        db.seed("users", { ...row(), version: (row().version ?? 0) + 1 });
      }
    });

    expect((await saveProfile({ bio: "Нова" })).status).toBe(200);
    expect(db.count("Get", "users")).toBe(3); // a read before each of the three writes
    expect(row()).toMatchObject({ bio: "Нова", version: 3 });
  });

  it("gives up with 409 if the row keeps changing underneath it, and writes nothing", async () => {
    db.seed("users", user(ME, { bio: "Стара" }));
    db.onBeforeSend((call) => {
      if (call.kind === "Put" && call.table === "users") db.seed("users", { ...row(), version: (row().version ?? 0) + 1 });
    });

    const res = await saveProfile({ bio: "Нова" });

    expect(res.status).toBe(409);
    expect(row().bio).toBe("Стара");
    expect(db.count("Put", "users")).toBe(4);
  });

  it("does not retry a failure that isn't a lost race", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.seed("users", user(ME));
    db.failOn((c) => c.kind === "Put" && c.table === "users");
    expect((await saveProfile({ bio: "Нова" })).status).toBe(500);
    expect(db.count("Put", "users")).toBe(1);
  });
});

describe("the first login creates the row, and never replaces one", () => {
  const OLENA = { id: ME, first_name: "Олена", last_name: "Гравчиня", username: "olena" };

  it("creates it without a version", async () => {
    telegram.addMember(ME);
    await call("POST /auth/telegram", { body: signedLoginPayload(OLENA) });
    expect(row()).toMatchObject({ firstName: "Олена" });
    expect(row().version).toBeUndefined();
  });

  it("two logins at once leave one row, and neither undoes a profile saved in between", async () => {
    telegram.addMember(ME);
    let raced = false;
    db.onBeforeSend((call) => {
      // The row is created by the other login after this one found none, before this one writes.
      if (!raced && call.kind === "Put" && call.table === "users") {
        raced = true;
        db.seed("users", user(ME, { firstName: "Вже є", bio: "Збережена біографія" }));
      }
    });

    const res = await call("POST /auth/telegram", { body: signedLoginPayload(OLENA) });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ firstName: "Вже є", bio: "Збережена біографія" });
    expect(row()).toMatchObject({ firstName: "Вже є", bio: "Збережена біографія" });
  });
});
