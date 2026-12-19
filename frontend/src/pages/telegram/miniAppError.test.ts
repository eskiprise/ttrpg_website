import { describe, expect, it } from "vitest";
import { CLUB_MEMBERS_ONLY_ERROR } from "@ttrpg-club/shared";
import { miniAppErrorText } from "./miniAppError";

const t = (key: string) => `<${key}>`;

describe("miniAppErrorText", () => {
  it("says in its own words that the visitor is not in the club chat", () => {
    expect(miniAppErrorText(new Error(CLUB_MEMBERS_ONLY_ERROR), t)).toBe("<telegramApp.membersOnly>");
  });

  it("shows any other server message as it is", () => {
    expect(miniAppErrorText(new Error("Game not found"), t)).toBe("Game not found");
    expect(miniAppErrorText(new Error("You must vote on this session before leaving extended feedback"), t)).toBe(
      "You must vote on this session before leaving extended feedback"
    );
  });

  it("falls back to the generic text for something that is not an error", () => {
    expect(miniAppErrorText("boom", t)).toBe("<common.somethingWrong>");
    expect(miniAppErrorText(undefined, t)).toBe("<common.somethingWrong>");
  });
});
