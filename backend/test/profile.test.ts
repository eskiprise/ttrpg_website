import { describe, expect, it } from "vitest";
import type { User } from "@ttrpg-club/shared";
import { user } from "./data";
import { call, tokenFor, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

const ME = 4242;

describe("GET /me", () => {
  it("returns the member's own profile", async () => {
    db.seed("users", user(ME, { bio: "Люблю підземелля", telegramOrViberContact: "@olena" }));
    const res = await call("GET /me", { token: await tokenFor(ME) });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ isAdmin: false, user: { userId: "4242", bio: "Люблю підземелля", telegramOrViberContact: "@olena" } });
  });
});

describe("PATCH /me/profile", () => {
  const patch = (body: unknown, token?: string) => call("PATCH /me/profile", { body, token });

  it("requires a login", async () => {
    expect((await patch({ bio: "x" })).status).toBe(401);
  });

  it("updates only the fields that were sent", async () => {
    db.seed("users", user(ME, { bio: "Стара", telegramOrViberContact: "@old", profilePictureUrl: "https://cdn.example/a.jpg" }));

    const res = await patch({ bio: "Нова біографія" }, await tokenFor(ME));

    expect(res.status).toBe(200);
    expect(db.row<User>("users", { userId: String(ME) })).toMatchObject({
      bio: "Нова біографія",
      telegramOrViberContact: "@old",
      profilePictureUrl: "https://cdn.example/a.jpg",
    });
  });

  it("never touches roles, names or ids, whatever the client sends", async () => {
    db.seed("users", user(ME, { firstName: "Олена", roles: ["player"] }));

    await patch({ bio: "x", roles: ["admin", "dm"], userId: "1", firstName: "Хакер" }, await tokenFor(ME));

    expect(db.row<User>("users", { userId: String(ME) })).toMatchObject({ userId: "4242", firstName: "Олена", roles: ["player"] });
  });

  it("changes nothing for an empty body", async () => {
    const before = user(ME, { bio: "Та сама" });
    db.seed("users", before);
    await patch({}, await tokenFor(ME));
    expect(db.row("users", { userId: String(ME) })).toEqual(JSON.parse(JSON.stringify(before)));
  });

  // KNOWN ISSUES (code review, 2026-12). Flip each to plain `it` once it's validated.
  it.fails("limits how long a bio can be", async () => {
    db.seed("users", user(ME));
    const res = await patch({ bio: "а".repeat(100_000) }, await tokenFor(ME));
    expect(res.status).toBe(400);
  });

  it.fails("only accepts a profile picture from the club's own image CDN", async () => {
    db.seed("users", user(ME));
    const res = await patch({ profilePictureUrl: "https://tracker.example/pixel.gif" }, await tokenFor(ME));
    expect(res.status).toBe(400);
  });
});

describe("POST /me/avatar-upload-url", () => {
  const presign = (body: unknown, token?: string) => call("POST /me/avatar-upload-url", { body, token });

  it("requires a login", async () => {
    expect((await presign({})).status).toBe(401);
  });

  it("hands out a presigned upload URL under the member's own folder", async () => {
    const res = await presign({ contentType: "image/png" }, await tokenFor(ME));

    expect(res.status).toBe(200);
    expect(res.body.objectKey).toMatch(/^avatars\/4242\/[0-9a-f-]{36}\.png$/);
    expect(res.body.expiresInSeconds).toBe(300);
    expect(res.body.uploadUrl).toContain("test-avatars");
    expect(res.body.uploadUrl).toContain("X-Amz-Signature=");
  });

  it("defaults to JPEG", async () => {
    const res = await presign({}, await tokenFor(ME));
    expect(res.body.objectKey).toMatch(/\.jpg$/);
  });

  it.each([["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"]])("accepts %s", async (contentType, extension) => {
    const res = await presign({ contentType }, await tokenFor(ME));
    expect(res.body.objectKey).toMatch(new RegExp(`\\.${extension}$`));
  });

  it.each(["image/gif", "image/svg+xml", "text/html", "video/mp4"])("refuses %s", async (contentType) => {
    const res = await presign({ contentType }, await tokenFor(ME));
    expect(res.status).toBe(400);
  });
});
