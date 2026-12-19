import { describe, expect, it, vi } from "vitest";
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

  it("changes nothing but the write counter for an empty body", async () => {
    const before = user(ME, { bio: "Та сама" });
    db.seed("users", before);
    await patch({}, await tokenFor(ME));
    expect(db.row("users", { userId: String(ME) })).toEqual({ ...JSON.parse(JSON.stringify(before)), version: 1 });
  });

  describe("limits", () => {
    it("takes a bio of 2000 characters and refuses 2001", async () => {
      db.seed("users", user(ME));
      const token = await tokenFor(ME);
      expect((await patch({ bio: "а".repeat(2000) }, token)).status).toBe(200);
      const tooLong = await patch({ bio: "а".repeat(2001) }, token);
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.error).toBe("bio must be at most 2000 characters");
      expect(db.row<User>("users", { userId: String(ME) })?.bio).toHaveLength(2000);
    });

    it("takes a contact of 100 characters and refuses 101", async () => {
      db.seed("users", user(ME));
      const token = await tokenFor(ME);
      expect((await patch({ telegramOrViberContact: "я".repeat(100) }, token)).status).toBe(200);
      expect((await patch({ telegramOrViberContact: "я".repeat(101) }, token)).status).toBe(400);
    });

    it("clears a bio when it is sent empty", async () => {
      db.seed("users", user(ME, { bio: "Стара" }));
      await patch({ bio: "" }, await tokenFor(ME));
      expect(db.row<User>("users", { userId: String(ME) })?.bio).toBe("");
    });

    it.each(["bio", "telegramOrViberContact", "profilePictureUrl"])("%s must be text", async (field) => {
      db.seed("users", user(ME));
      for (const wrong of [123, true, ["a"], { a: 1 }]) {
        const res = await patch({ [field]: wrong }, await tokenFor(ME));
        expect(res.status, `${field}=${JSON.stringify(wrong)}`).toBe(400);
      }
    });
  });

  describe("profile picture — shown on public pages, so it has to be one the site uploaded", () => {
    const UUID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const own = (ext = "png") => `https://cdn.test/avatars/${ME}/${UUID}.${ext}`;
    const set = async (profilePictureUrl: string) => patch({ profilePictureUrl }, await tokenFor(ME));
    const stored = () => db.row<User>("users", { userId: String(ME) })?.profilePictureUrl;

    it.each(["jpg", "png", "webp"])("accepts the member's own upload (%s)", async (ext) => {
      db.seed("users", user(ME));
      expect((await set(own(ext))).status).toBe(200);
      expect(stored()).toBe(own(ext));
    });

    it("accepts the picture it already has — saving again is not a change", async () => {
      db.seed("users", user(ME, { profilePictureUrl: "https://t.me/i/userpic/320/abc.jpg" })); // from the Telegram login
      expect((await set("https://t.me/i/userpic/320/abc.jpg")).status).toBe(200);
    });

    it("removes the picture when sent empty", async () => {
      db.seed("users", user(ME, { profilePictureUrl: own() }));
      expect((await set("")).status).toBe(200);
      expect(stored()).toBeUndefined();
    });

    it.each([
      ["another site", "https://tracker.example/avatars/4242/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png"],
      ["a lookalike host", "https://cdn.test.evil.example/avatars/4242/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png"],
      ["credentials in front of the host", "https://cdn.test@evil.example/avatars/4242/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png"],
      ["plain http", "http://cdn.test/avatars/4242/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png"],
      ["someone else's folder", "https://cdn.test/avatars/7777/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png"], // same id length as ME, so only the folder differs
      ["a system cover", "https://cdn.test/systems/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png"],
      ["a path that climbs out", "https://cdn.test/avatars/4242/../../x/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png"],
      ["an SVG", "https://cdn.test/avatars/4242/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.svg"],
      ["a made-up file name", "https://cdn.test/avatars/4242/pixel.png"],
      ["a tracking query string", "https://cdn.test/avatars/4242/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png?uid=1"],
      ["a fragment", "https://cdn.test/avatars/4242/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png#x"],
      ["not a URL", "not a url"],
      ["a javascript: URL", "javascript:alert(1)"],
      ["a data: URL", "data:image/png;base64,AAAA"],
    ])("refuses %s", async (_label, url) => {
      db.seed("users", user(ME));
      const res = await set(url);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("profilePictureUrl must be a picture uploaded through the site");
      expect(stored()).toBeUndefined();
    });

    it("refuses an address over 500 characters", async () => {
      db.seed("users", user(ME));
      expect((await set(`${own()}?${"a".repeat(500)}`)).status).toBe(400);
    });

    it("does not check the host until AVATAR_CDN_BASE_URL is configured — but still the https and the path", async () => {
      vi.stubEnv("AVATAR_CDN_BASE_URL", "");
      db.seed("users", user(ME));
      expect((await set(`https://d123.cloudfront.net/avatars/${ME}/${UUID}.png`)).status).toBe(200);
      expect((await set(`https://d123.cloudfront.net/other/${UUID}.png`)).status).toBe(400);
      expect((await set(`http://d123.cloudfront.net/avatars/${ME}/${UUID}.png`)).status).toBe(400);
    });

    it("copes with a trailing slash on AVATAR_CDN_BASE_URL", async () => {
      vi.stubEnv("AVATAR_CDN_BASE_URL", "https://cdn.test/");
      db.seed("users", user(ME));
      expect((await set(own())).status).toBe(200);
    });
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
