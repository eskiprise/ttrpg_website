import { describe, expect, it } from "vitest";
import type { GameSystem, GameSystemDetail, GameSystemWithCount } from "@ttrpg-club/shared";
import { poll, system, vote } from "./data";
import { adminToken, call, tokenFor, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

const DND = "d1feef98-99be-492e-b522-cda9665fde93";
const BLADES = "5fcca94e-b2ff-4f7e-9fbe-6e4108b964f8";
const MORK_A = "3e04db3a-ad85-42f2-aa15-e59f913dbd27";
const MORK_B = "aaaa1111-0000-0000-0000-000000000000";

const list = (token?: string) => call("GET /game-systems", { token });
const detail = (param: string) => call("GET /game-systems/{systemId}", { params: { systemId: param } });
const patch = (systemId: string, body: unknown, token?: string) =>
  call("PATCH /admin/game-systems/{systemId}", { params: { systemId }, body, token });
const create = (body: unknown, token?: string) => call("POST /admin/game-systems", { body, token });
const stored = (systemId: string) => db.row<GameSystem>("game_systems", { systemId });

describe("GET /game-systems", () => {
  it("counts each system's games by matching poll titles to its name or aliases", async () => {
    db.seed(
      "game_systems",
      system(DND, "D&D", { aliases: ["DnD", "Dungeons and Dragons"] }),
      system(BLADES, "Клинки в пітьмі", { aliases: ["Blades in the Dark"] })
    );
    db.seed(
      "rating_polls",
      poll("p1", { questionText: "Оцінка (D&D: Шахти)" }),
      poll("p2", { questionText: "Оцінка (DnD. Дракон)" }),
      poll("p3", { questionText: "Оцінка (Blades in the Dark - Ніч)" }),
      poll("p4", { questionText: "Оцінка (Невідома гра)" })
    );

    const res = await list();

    const bySystem = Object.fromEntries(res.body.systems.map((s: GameSystemWithCount) => [s.name, s.sessionCount]));
    expect(bySystem).toEqual({ "D&D": 2, "Клинки в пітьмі": 1 });
  });

  it("orders the most played first, then by displayIndex, then by name", async () => {
    db.seed(
      "game_systems",
      system("s-b", "Бета", { displayIndex: 2 }),
      system("s-a", "Альфа", { displayIndex: 2 }),
      system("s-c", "Гамма", { displayIndex: 1 }),
      system("s-top", "Топ")
    );
    db.seed("rating_polls", poll("p1", { questionText: "Оцінка (Топ: 1)" }), poll("p2", { questionText: "Оцінка (Топ: 2)" }));

    const names = (await list()).body.systems.map((s: GameSystemWithCount) => s.name);

    expect(names).toEqual(["Топ", "Гамма", "Альфа", "Бета"]);
  });

  it("gives every system a unique readable slug without storing anything", async () => {
    db.seed(
      "game_systems",
      system(DND, "D&D"),
      system(BLADES, "Клинки в пітьмі"),
      system(MORK_A, "Mork Borg"),
      system(MORK_B, "Mörk Borg")
    );

    const slugs = Object.fromEntries((await list()).body.systems.map((s: GameSystemWithCount) => [s.systemId, s.slug]));

    expect(slugs[DND]).toBe("dnd");
    expect(slugs[BLADES]).toBe("klynky-v-pitmi");
    expect(slugs[MORK_A]).toBe("mork-borg");
    expect(slugs[MORK_B]).toBe("mork-borg-aaaa"); // the clash is settled by id order, so it's stable
    expect(stored(DND)).not.toHaveProperty("slug"); // a read never writes
  });

  it("keeps a stored slug and works around it", async () => {
    db.seed("game_systems", system(DND, "D&D", { slug: "dungeons" }), system("s-2", "Dungeons"));
    const slugs = Object.fromEntries((await list()).body.systems.map((s: GameSystemWithCount) => [s.systemId, s.slug]));
    expect(slugs[DND]).toBe("dungeons");
    expect(slugs["s-2"]).toBe("dungeons-s-2"); // "dungeons" is taken, so the id's first four characters are added
  });

  it("shows only an admin the polls that match no system", async () => {
    db.seed("game_systems", system(DND, "D&D"));
    db.seed(
      "rating_polls",
      poll("p1", { questionText: "Оцінка (ShadowCity: Кров та Неон)" }),
      poll("p2", { questionText: "Оцінка (ShadowCity: Друга)" })
    );

    expect((await list()).body).not.toHaveProperty("unmatched");
    expect((await list(await tokenFor(4242))).body).not.toHaveProperty("unmatched");
    expect((await list(await adminToken())).body.unmatched).toEqual([
      { prefix: "ShadowCity", count: 2, exampleTitle: expect.any(String) },
    ]);
  });
});

describe("GET /game-systems/{systemId}", () => {
  function seedDnd() {
    db.seed("game_systems", system(DND, "D&D", { aliases: ["DnD"] }));
    db.seed(
      "rating_polls",
      poll("p1", { createdAt: "2026-07-01T10:00:00.000Z", questionText: "Оцінка (D&D: Шахти)", creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }),
      poll("p2", { createdAt: "2026-08-01T10:00:00.000Z", questionText: "Оцінка (DnD: Дракон)", creatorUserId: 111, creatorFirstName: "Марія", creatorLastName: "Майстер" }),
      poll("p3", { createdAt: "2026-09-01T10:00:00.000Z", questionText: "Оцінка (D&D: Ліс)", creatorUserId: 222, creatorFirstName: "Петро", creatorLastName: "Ведучий" }),
      poll("p4", { createdAt: "2026-09-02T10:00:00.000Z", questionText: "Оцінка (D&D: Без майстра)", creatorUserId: undefined, creatorFirstName: undefined, creatorLastName: undefined }),
      poll("other", { questionText: "Оцінка (Delta Green: Справа)" })
    );
    db.seed(
      "rating_votes",
      vote("p1", 501, 8), vote("p1", 502, 10), // avg 9
      vote("p2", 501, 6),                      // avg 6
      vote("other", 501, 1)
    );
  }

  it("finds a system by id, by slug, and by a former slug", async () => {
    db.seed("game_systems", system(DND, "D&D", { slug: "dnd", previousSlugs: ["dungeons-and-dragons"] }));
    for (const param of [DND, "dnd", "dungeons-and-dragons"]) {
      const res = await detail(param);
      expect(res.status, param).toBe(200);
      expect(res.body.system.systemId).toBe(DND);
      expect(res.body.system.slug).toBe("dnd");
    }
  });

  it("answers 404 for something that is none of those", async () => {
    db.seed("game_systems", system(DND, "D&D"));
    expect((await detail("nope")).status).toBe(404);
  });

  it("lists the system's games newest first, with the count", async () => {
    seedDnd();
    const { body } = (await detail(DND)) as { body: GameSystemDetail };
    expect(body.games.map((g) => g.pollId)).toEqual(["p4", "p3", "p2", "p1"]);
    expect(body.system.sessionCount).toBe(4);
  });

  it("averages the sessions' own averages, ignoring unrated ones", async () => {
    seedDnd();
    const { body } = await detail(DND);
    expect(body.averageScore).toBe(7.5); // (9 + 6) / 2
  });

  it("has no average when nothing was rated", async () => {
    db.seed("game_systems", system(DND, "D&D"));
    db.seed("rating_polls", poll("p1", { questionText: "Оцінка (D&D: Шахти)" }));
    expect((await detail(DND)).body.averageScore).toBeNull();
  });

  it("counts game masters by sessions run, most first, leaving out games with no GM", async () => {
    seedDnd();
    const { body } = await detail(DND);
    expect(body.gameMasters).toEqual([
      { displayName: "Марія Майстер", count: 2 },
      { displayName: "Петро Ведучий", count: 1 },
    ]);
  });
});

describe("POST /admin/game-systems", () => {
  it("is for admins only", async () => {
    expect((await create({ name: "Нова" })).status).toBe(401);
    expect((await create({ name: "Нова" }, await tokenFor(4242))).status).toBe(403);
    expect(db.rows("game_systems")).toEqual([]);
  });

  it("creates a system with an id and a slug fixed from the start", async () => {
    const res = await create({ name: "  Клинки в пітьмі " }, await adminToken());
    expect(res.status).toBe(201);
    expect(res.body.system).toMatchObject({ name: "Клинки в пітьмі", slug: "klynky-v-pitmi", aliases: [], description: "" });
    expect(res.body.system.systemId).toMatch(/^[0-9a-f-]{36}$/);
    expect(db.rows("game_systems")).toHaveLength(1);
  });

  it("requires a name", async () => {
    expect((await create({ name: "  " }, await adminToken())).status).toBe(400);
    expect((await create({}, await adminToken())).status).toBe(400);
  });

  it("suffixes a derived slug that is already taken, as a current or a former slug", async () => {
    db.seed("game_systems", system("a", "Alpha", { slug: "dnd" }), system("b", "Beta", { slug: "beta", previousSlugs: ["gamma"] }));
    const dnd = (await create({ name: "D&D" }, await adminToken())).body.system.slug;
    const gamma = (await create({ name: "Gamma" }, await adminToken())).body.system.slug;
    expect(dnd).toMatch(/^dnd-[0-9a-f]{4}$/);
    expect(gamma).toMatch(/^gamma-[0-9a-f]{4}$/);
  });

  it("takes an explicit slug, and refuses a bad or taken one", async () => {
    db.seed("game_systems", system("a", "Alpha", { slug: "alpha" }));
    const token = await adminToken();
    expect((await create({ name: "Нова", slug: "nova-gra" }, token)).body.system.slug).toBe("nova-gra");
    expect((await create({ name: "Нова", slug: "alpha" }, token)).status).toBe(409);
    expect((await create({ name: "Нова", slug: "Bad Slug" }, token)).status).toBe(400);
  });

  it("cleans up aliases: trimmed, de-duplicated the way the matcher sees them, capped", async () => {
    const aliases = ["  DnD ", "dnd", "D&D!", "", "x".repeat(80), ...Array.from({ length: 30 }, (_, i) => `Alias ${i}`)];
    const res = await create({ name: "D&D", aliases }, await adminToken());
    const saved: string[] = res.body.system.aliases;
    expect(saved[0]).toBe("DnD");
    expect(saved).not.toContain("dnd");
    expect(saved).toContain("x".repeat(60)); // cut to 60
    expect(saved).toHaveLength(20);
  });

  it("accepts only an https cover URL, or none", async () => {
    const token = await adminToken();
    expect((await create({ name: "A", imageUrl: "https://cdn.example/a.jpg" }, token)).status).toBe(201);
    expect((await create({ name: "B", imageUrl: "http://cdn.example/a.jpg" }, token)).status).toBe(400);
    expect((await create({ name: "C", imageUrl: "javascript:alert(1)" }, token)).status).toBe(400);
    expect((await create({ name: "D", aliases: "not-an-array" }, token)).status).toBe(400);
  });
});

describe("admin input that is not text", () => {
  it("is a 400 for a name or description that is not a string, and a name over 100 characters", async () => {
    const token = await adminToken();
    expect((await create({ name: 123 }, token)).status).toBe(400);
    expect((await create({ name: "A", description: 5 }, token)).status).toBe(400);
    expect((await create({ name: "я".repeat(101) }, token)).status).toBe(400);
    expect((await create({ name: "я".repeat(100) }, token)).status).toBe(201);
    expect((await create({ name: "B", description: "я".repeat(5001) }, token)).status).toBe(400);
    db.seed("game_systems", system(DND, "D&D"));
    expect((await patch(DND, { name: 5 }, token)).status).toBe(400);
    expect((await patch(DND, { description: { a: 1 } }, token)).status).toBe(400);
  });
});

describe("PATCH /admin/game-systems/{systemId}", () => {
  it("is for admins only and 404s an unknown system", async () => {
    db.seed("game_systems", system(DND, "D&D"));
    expect((await patch(DND, { name: "x" })).status).toBe(401);
    expect((await patch(DND, { name: "x" }, await tokenFor(4242))).status).toBe(403);
    expect((await patch("nope", { name: "x" }, await adminToken())).status).toBe(404);
  });

  it("changes only what was sent — saving aliases must not blank the name", async () => {
    db.seed("game_systems", system(DND, "D&D", { description: "Фентезі", displayIndex: 3, imageUrl: "https://cdn.example/a.jpg" }));

    const res = await patch(DND, { aliases: ["DnD"] }, await adminToken());

    expect(res.status).toBe(200);
    expect(stored(DND)).toMatchObject({ name: "D&D", description: "Фентезі", displayIndex: 3, imageUrl: "https://cdn.example/a.jpg", aliases: ["DnD"] });
  });

  it("refuses an empty name", async () => {
    db.seed("game_systems", system(DND, "D&D"));
    expect((await patch(DND, { name: "  " }, await adminToken())).status).toBe(400);
    expect(stored(DND)?.name).toBe("D&D");
  });

  it("removes a cover when imageUrl is cleared", async () => {
    db.seed("game_systems", system(DND, "D&D", { imageUrl: "https://cdn.example/a.jpg" }));
    await patch(DND, { imageUrl: "" }, await adminToken());
    expect(stored(DND)).not.toHaveProperty("imageUrl");
  });

  it("fixes the page's address on the first save, so a rename does not move the page", async () => {
    db.seed("game_systems", system(BLADES, "Клинки в пітьмі"));
    await patch(BLADES, { name: "Blades in the Dark" }, await adminToken());
    expect(stored(BLADES)).toMatchObject({ name: "Blades in the Dark", slug: "klynky-v-pitmi" });
    expect((await detail("klynky-v-pitmi")).status).toBe(200);
  });

  it("keeps the old address working when the slug is changed, and drops it again if reverted", async () => {
    db.seed("game_systems", system(BLADES, "Клинки в пітьмі"));
    const token = await adminToken();

    await patch(BLADES, { slug: "blades-in-the-dark" }, token);
    expect(stored(BLADES)).toMatchObject({ slug: "blades-in-the-dark", previousSlugs: ["klynky-v-pitmi"] });
    expect((await detail("klynky-v-pitmi")).body.system.slug).toBe("blades-in-the-dark");

    await patch(BLADES, { slug: "klynky-v-pitmi" }, token);
    expect(stored(BLADES)).toMatchObject({ slug: "klynky-v-pitmi", previousSlugs: ["blades-in-the-dark"] });
  });

  it.each([
    ["Bad Slug", 400],
    ["x".repeat(61), 400],
    ["-dash", 400],
    ["кирилиця", 400],
    [DND, 400], // would be indistinguishable from an id
  ])("rejects the slug %s", async (slug, status) => {
    db.seed("game_systems", system(DND, "D&D"));
    expect((await patch(DND, { slug }, await adminToken())).status).toBe(status);
  });

  it("refuses a slug another system uses now or used before", async () => {
    db.seed("game_systems", system("a", "Alpha", { slug: "alpha", previousSlugs: ["old-alpha"] }), system("b", "Beta"));
    const token = await adminToken();
    expect((await patch("b", { slug: "alpha" }, token)).status).toBe(409);
    expect((await patch("b", { slug: "old-alpha" }, token)).status).toBe(409);
  });

  it("trims and lowercases a typed slug; an empty one means 'derive it from the name'", async () => {
    db.seed("game_systems", system(DND, "D&D"));
    const token = await adminToken();
    await patch(DND, { slug: "  Dungeons  " }, token);
    expect(stored(DND)?.slug).toBe("dungeons");
    await patch(DND, { slug: "" }, token);
    expect(stored(DND)?.slug).toBe("dnd");
  });
});

describe("DELETE /admin/game-systems/{systemId}", () => {
  it("is for admins only, and removes just that system", async () => {
    db.seed("game_systems", system(DND, "D&D"), system(BLADES, "Клинки"));
    expect((await call("DELETE /admin/game-systems/{systemId}", { params: { systemId: DND } })).status).toBe(401);
    expect((await call("DELETE /admin/game-systems/{systemId}", { params: { systemId: DND }, token: await tokenFor(4242) })).status).toBe(403);

    const res = await call("DELETE /admin/game-systems/{systemId}", { params: { systemId: DND }, token: await adminToken() });

    expect(res.status).toBe(204);
    expect(db.rows<GameSystem>("game_systems").map((s) => s.systemId)).toEqual([BLADES]);
  });
});

describe("POST /admin/game-systems/image-upload-url", () => {
  it("presigns an image upload for admins only", async () => {
    expect((await call("POST /admin/game-systems/image-upload-url", { body: {} })).status).toBe(401);
    expect((await call("POST /admin/game-systems/image-upload-url", { body: {}, token: await tokenFor(4242) })).status).toBe(403);

    const res = await call("POST /admin/game-systems/image-upload-url", { body: { contentType: "image/webp" }, token: await adminToken() });
    expect(res.status).toBe(200);
    expect(res.body.objectKey).toMatch(/^systems\/[0-9a-f-]{36}\.webp$/);
  });
});
