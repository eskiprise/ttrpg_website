import { describe, expect, it } from "vitest";
import { systemPath } from "./systemPath";

describe("systemPath", () => {
  it("links a system by its readable slug", () => {
    expect(systemPath({ systemId: "d1feef98", slug: "dnd" })).toBe("/game-systems/dnd");
  });

  it("falls back to the id when the API sent no slug", () => {
    expect(systemPath({ systemId: "d1feef98" })).toBe("/game-systems/d1feef98");
    expect(systemPath({ systemId: "d1feef98", slug: "" })).toBe("/game-systems/d1feef98");
  });
});
