import { describe, expect, it } from "vitest";
import type { MediaItem } from "@ttrpg-club/shared";
import { adminToken, call, tokenFor, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

const photo = (mediaId: string, displayIndex: number, over: Partial<MediaItem> = {}): MediaItem => ({
  mediaId,
  kind: "photo",
  url: `https://cdn.example/${mediaId}.jpg`,
  displayIndex,
  createdAt: "2026-09-01T10:00:00.000Z",
  ...over,
});

const create = (body: unknown, token?: string) => call("POST /admin/media", { body, token });
const update = (mediaId: string, body: unknown, token?: string) =>
  call("PATCH /admin/media/{mediaId}", { params: { mediaId }, body, token });
const stored = (mediaId: string) => db.row<MediaItem>("club_media", { mediaId });

describe("GET /media (public)", () => {
  it("lists the gallery in display order, oldest first among equals", async () => {
    db.seed(
      "club_media",
      photo("c", 2),
      photo("a", 0),
      photo("b2", 1, { createdAt: "2026-09-02T10:00:00.000Z" }),
      photo("b1", 1)
    );
    const res = await call("GET /media");
    expect(res.status).toBe(200);
    expect(res.body.items.map((m: MediaItem) => m.mediaId)).toEqual(["a", "b1", "b2", "c"]);
  });

  it("is empty, not an error, before anything is uploaded", async () => {
    expect((await call("GET /media")).body).toEqual({ items: [] });
  });
});

describe("POST /admin/media", () => {
  it("is for admins only", async () => {
    const body = { kind: "photo", url: "https://cdn.example/a.jpg" };
    expect((await create(body)).status).toBe(401);
    expect((await create(body, await tokenFor(300))).status).toBe(403);
    expect(db.rows("club_media")).toEqual([]);
  });

  it("adds a photo to the end of the gallery", async () => {
    db.seed("club_media", photo("a", 0), photo("b", 4));
    const res = await create({ kind: "photo", url: "https://cdn.example/new.jpg", caption: "  Наш стіл  " }, await adminToken());
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({ kind: "photo", url: "https://cdn.example/new.jpg", caption: "Наш стіл", displayIndex: 5 });
    expect(res.body.item.mediaId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("starts the numbering at 0 for the first item", async () => {
    const res = await create({ kind: "photo", url: "https://cdn.example/a.jpg" }, await adminToken());
    expect(res.body.item.displayIndex).toBe(0);
  });

  it("takes an explicit position", async () => {
    const res = await create({ kind: "photo", url: "https://cdn.example/a.jpg", displayIndex: 7 }, await adminToken());
    expect(res.body.item.displayIndex).toBe(7);
  });

  it("adds a video with its poster", async () => {
    const res = await create(
      { kind: "video", url: "https://cdn.example/v.mp4", posterUrl: "https://cdn.example/v.jpg" },
      await adminToken()
    );
    expect(res.body.item).toMatchObject({ kind: "video", posterUrl: "https://cdn.example/v.jpg" });
  });

  it("only allows a poster on a video", async () => {
    const res = await create({ kind: "photo", url: "https://cdn.example/a.jpg", posterUrl: "https://cdn.example/p.jpg" }, await adminToken());
    expect(res.status).toBe(400);
  });

  it("needs a kind and an https URL", async () => {
    const token = await adminToken();
    expect((await create({ url: "https://cdn.example/a.jpg" }, token)).status).toBe(400);
    expect((await create({ kind: "audio", url: "https://cdn.example/a.mp3" }, token)).status).toBe(400);
    expect((await create({ kind: "photo" }, token)).status).toBe(400);
    expect((await create({ kind: "photo", url: "http://cdn.example/a.jpg" }, token)).status).toBe(400);
    expect((await create({ kind: "photo", url: "javascript:alert(1)" }, token)).status).toBe(400);
  });

  it("trims captions and cuts them at 200 characters", async () => {
    const res = await create({ kind: "photo", url: "https://cdn.example/a.jpg", caption: "я".repeat(300) }, await adminToken());
    expect(res.body.item.caption).toHaveLength(200);
    const blank = await create({ kind: "photo", url: "https://cdn.example/b.jpg", caption: "   " }, await adminToken());
    expect(blank.body.item).not.toHaveProperty("caption");
  });
});

describe("PATCH /admin/media/{mediaId}", () => {
  it("is for admins only, and 404s an unknown item", async () => {
    db.seed("club_media", photo("a", 0));
    expect((await update("a", { caption: "x" })).status).toBe(401);
    expect((await update("a", { caption: "x" }, await tokenFor(300))).status).toBe(403);
    expect((await update("nope", { caption: "x" }, await adminToken())).status).toBe(404);
  });

  it("changes only what was sent — reordering must not drop the caption", async () => {
    db.seed("club_media", photo("a", 0, { caption: "Підпис" }));
    await update("a", { displayIndex: 3 }, await adminToken());
    expect(stored("a")).toMatchObject({ displayIndex: 3, caption: "Підпис", url: "https://cdn.example/a.jpg" });
  });

  it("edits and clears a caption", async () => {
    db.seed("club_media", photo("a", 0, { caption: "Старий" }));
    await update("a", { caption: "Новий" }, await adminToken());
    expect(stored("a")?.caption).toBe("Новий");
    await update("a", { caption: "" }, await adminToken());
    expect(stored("a")).not.toHaveProperty("caption");
  });

  it("never lets the URL be swapped for another", async () => {
    db.seed("club_media", photo("a", 0));
    await update("a", { url: "https://evil.example/x.jpg", kind: "video" }, await adminToken());
    expect(stored("a")).toMatchObject({ url: "https://cdn.example/a.jpg", kind: "photo" });
  });
});

describe("DELETE /admin/media/{mediaId}", () => {
  it("is for admins only, and removes just that item", async () => {
    db.seed("club_media", photo("a", 0), photo("b", 1));
    const remove = (token?: string) => call("DELETE /admin/media/{mediaId}", { params: { mediaId: "a" }, token });
    expect((await remove()).status).toBe(401);
    expect((await remove(await tokenFor(300))).status).toBe(403);
    expect((await remove(await adminToken())).status).toBe(204);
    expect(db.rows<MediaItem>("club_media").map((m) => m.mediaId)).toEqual(["b"]);
  });
});

describe("POST /admin/media/upload-url", () => {
  const presign = (body: unknown, token?: string) => call("POST /admin/media/upload-url", { body, token });

  it("is for admins only", async () => {
    expect((await presign({})).status).toBe(401);
    expect((await presign({}, await tokenFor(300))).status).toBe(403);
  });

  it.each([["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"], ["video/mp4", "mp4"], ["video/webm", "webm"]])(
    "presigns %s into the media/ folder",
    async (contentType, extension) => {
      const res = await presign({ contentType }, await adminToken());
      expect(res.status).toBe(200);
      expect(res.body.objectKey).toMatch(new RegExp(`^media/[0-9a-f-]{36}\\.${extension}$`));
    }
  );

  it("defaults to a JPEG", async () => {
    expect((await presign({}, await adminToken())).body.objectKey).toMatch(/\.jpg$/);
  });

  it.each(["image/gif", "application/pdf", "video/quicktime", "text/html"])("refuses %s", async (contentType) => {
    expect((await presign({ contentType }, await adminToken())).status).toBe(400);
  });
});
