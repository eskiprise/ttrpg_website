import { beforeEach, describe, expect, it } from "vitest";
import type { GameComment } from "@ttrpg-club/shared";
import { comment, poll } from "./data";
import { adminToken, call, tokenFor, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

const POLL = "poll-1";
const list = (token?: string) => call("GET /game-log/{pollId}/comments", { params: { pollId: POLL }, token });
const NICKNAME = /^[A-Z][a-z]+ [A-Z][a-z]+$/;

describe("GET /game-log/{pollId}/comments", () => {
  it("lists a game's comments oldest first, and only that game's", async () => {
    db.seed(
      "game_comments",
      comment(POLL, "01C", { text: "третій" }),
      comment(POLL, "01A", { text: "перший" }),
      comment("other-poll", "01B", { text: "чужий" }),
      comment(POLL, "01B", { text: "другий" })
    );

    const res = await list();

    expect(res.status).toBe(200);
    expect(res.body.comments.map((c: GameComment) => c.text)).toEqual(["перший", "другий", "третій"]);
  });

  it("shows real names to a logged-in member", async () => {
    db.seed("game_comments", comment(POLL, "01A", { displayName: "Олена Коментатор" }));
    const res = await list(await tokenFor(300, "Хтось"));
    expect(res.body.comments[0].displayName).toBe("Олена Коментатор");
  });

  it("gives a guest generated nicknames instead of names", async () => {
    db.seed("game_comments", comment(POLL, "01A", { displayName: "Олена Коментатор" }));
    const res = await list();
    expect(res.body.comments[0].displayName).toMatch(NICKNAME);
    expect(JSON.stringify(res.body)).not.toContain("Олена");
  });

  it("gives the same person the same nickname every time", async () => {
    db.seed(
      "game_comments",
      comment(POLL, "01A", { userId: "222" }),
      comment(POLL, "01B", { userId: "222" }),
      comment(POLL, "01C", { userId: "333", displayName: "Інший" })
    );
    const names = (await list()).body.comments.map((c: GameComment) => c.displayName);
    expect(names[0]).toBe(names[1]);
  });

  it("shows real names to guests too when the admin turns anonymizing off", async () => {
    db.seed("settings", { pk: "SETTINGS", anonymizeLoggedOutView: false });
    db.seed("game_comments", comment(POLL, "01A", { displayName: "Олена Коментатор" }));
    expect((await list()).body.comments[0].displayName).toBe("Олена Коментатор");
  });

  it("does not hand a guest the author's Telegram id — it would undo the nickname", async () => {
    db.seed("game_comments", comment(POLL, "01A", { userId: "222" }));
    const res = await list();
    expect(res.body.comments[0]).not.toHaveProperty("userId");
    expect(JSON.stringify(res.body)).not.toContain("222");
  });

  it("does not hand a guest the id either when the admin has turned anonymizing off — only the names are public then", async () => {
    db.seed("settings", { pk: "SETTINGS", anonymizeLoggedOutView: false });
    db.seed("game_comments", comment(POLL, "01A", { userId: "222", displayName: "Олена Коментатор" }));
    const res = await list();
    expect(res.body.comments[0].displayName).toBe("Олена Коментатор");
    expect(res.body.comments[0]).not.toHaveProperty("userId");
  });

  it("still gives a logged-in member the author's id", async () => {
    db.seed("game_comments", comment(POLL, "01A", { userId: "222" }));
    const res = await list(await tokenFor(300));
    expect(res.body.comments[0].userId).toBe("222");
  });
});

describe("POST /game-log/{pollId}/comments", () => {
  const post = (body: unknown, token?: string) =>
    call("POST /game-log/{pollId}/comments", { params: { pollId: POLL }, body, token });

  beforeEach(() => db.seed("rating_polls", poll(POLL)));

  it("requires a login", async () => {
    expect((await post({ text: "Привіт" })).status).toBe(401);
    expect(db.rows("game_comments")).toEqual([]);
  });

  it("stores the trimmed text under the session's name", async () => {
    const res = await post({ text: "  Було круто!  " }, await tokenFor(222, "Олена Коментатор"));

    expect(res.status).toBe(201);
    expect(res.body.comment).toMatchObject({ pollId: POLL, userId: "222", displayName: "Олена Коментатор", text: "Було круто!" });
    expect(res.body.comment.commentId).toMatch(/^[0-9A-Z]{26}$/); // a ULID, so ids sort by time
    expect(db.rows<GameComment>("game_comments")).toHaveLength(1);
  });

  it("ignores any author fields the client sends", async () => {
    await post({ text: "Привіт", userId: "999", displayName: "Адмін" }, await tokenFor(222, "Олена"));
    expect(db.rows<GameComment>("game_comments")[0]).toMatchObject({ userId: "222", displayName: "Олена" });
  });

  it("rejects an empty comment", async () => {
    const token = await tokenFor(222);
    expect((await post({ text: "   " }, token)).status).toBe(400);
    expect((await post({}, token)).status).toBe(400);
  });

  it("allows 2000 characters and rejects 2001", async () => {
    const token = await tokenFor(222);
    expect((await post({ text: "а".repeat(2000) }, token)).status).toBe(201);
    expect((await post({ text: "а".repeat(2001) }, token)).status).toBe(400);
  });

  it("refuses a comment on a game that does not exist, and stores nothing", async () => {
    const res = await call("POST /game-log/{pollId}/comments", {
      params: { pollId: "made-up" },
      body: { text: "Привіт" },
      token: await tokenFor(222),
    });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Game not found");
    expect(db.rows("game_comments")).toEqual([]);
  });

  it("says the text is wrong before it looks the game up", async () => {
    const res = await call("POST /game-log/{pollId}/comments", { params: { pollId: "made-up" }, body: { text: " " }, token: await tokenFor(222) });
    expect(res.status).toBe(400);
  });

  it.each([123, true, ["a"], { a: 1 }])("rejects text that is not a string: %j", async (text) => {
    const res = await post({ text }, await tokenFor(222));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("text must be a string");
  });
});

describe("DELETE /admin/game-log/{pollId}/comments/{commentId}", () => {
  const remove = (token?: string) =>
    call("DELETE /admin/game-log/{pollId}/comments/{commentId}", { params: { pollId: POLL, commentId: "01A" }, token });

  it("is for admins only", async () => {
    db.seed("game_comments", comment(POLL, "01A"));
    expect((await remove()).status).toBe(401);
    expect((await remove(await tokenFor(222))).status).toBe(403);
    expect(db.rows("game_comments")).toHaveLength(1);
  });

  it("removes just that comment", async () => {
    db.seed("game_comments", comment(POLL, "01A"), comment(POLL, "01B"));
    expect((await remove(await adminToken())).status).toBe(204);
    expect(db.rows<GameComment>("game_comments").map((c) => c.commentId)).toEqual(["01B"]);
  });
});
