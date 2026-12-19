import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { describe, expect, it } from "vitest";
import { optionalText, parseJsonBody, requiredText } from "../src/lib/request";
import { HttpError } from "../src/lib/response";

const event = (body?: string | null) => ({ body }) as unknown as APIGatewayProxyEventV2;
const status = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof HttpError ? error.statusCode : "other error";
  }
  return "no error";
};

describe("parseJsonBody", () => {
  it("returns the object that was sent", () => {
    expect(parseJsonBody(event('{"a":1,"b":[2]}'))).toEqual({ a: 1, b: [2] });
  });

  it.each([undefined, null, "", "   ", "\n"])("treats an empty body (%j) as {}", (body) => {
    expect(parseJsonBody(event(body))).toEqual({});
  });

  it.each(["{not json", "{", "undefined", "'a'", "{a:1}"])("answers 400 for broken JSON: %s", (body) => {
    expect(status(() => parseJsonBody(event(body)))).toBe(400);
  });

  it.each(["null", "42", "true", '"text"', "[]", "[1,2]"])("answers 400 for JSON that is not an object: %s", (body) => {
    expect(status(() => parseJsonBody(event(body)))).toBe(400);
  });
});

describe("optionalText", () => {
  it("is undefined when the field was not sent, so a caller can leave it alone", () => {
    expect(optionalText(undefined, "bio", 10)).toBeUndefined();
    expect(optionalText(null, "bio", 10)).toBeUndefined();
  });

  it("trims, and keeps an empty string so a caller can treat it as 'clear'", () => {
    expect(optionalText("  привіт  ", "bio", 10)).toBe("привіт");
    expect(optionalText("   ", "bio", 10)).toBe("");
  });

  it("allows exactly the limit, counted after trimming", () => {
    expect(optionalText("а".repeat(10), "bio", 10)).toHaveLength(10);
    expect(optionalText(` ${"а".repeat(10)} `, "bio", 10)).toHaveLength(10);
    expect(status(() => optionalText("а".repeat(11), "bio", 10))).toBe(400);
  });

  it.each([1, 0, true, false, ["a"], { a: 1 }])("rejects a non-string: %j", (value) => {
    expect(status(() => optionalText(value, "bio", 10))).toBe(400);
  });

  it("names the field in its error", () => {
    expect(() => optionalText(5, "bio", 10)).toThrow("bio must be a string");
    expect(() => optionalText("а".repeat(11), "bio", 10)).toThrow("bio must be at most 10 characters");
  });
});

describe("requiredText", () => {
  it("returns the trimmed text", () => {
    expect(requiredText(" Іра ", "firstName", 10)).toBe("Іра");
  });

  it.each([undefined, null, "", "   "])("insists on something: %j", (value) => {
    expect(() => requiredText(value, "firstName", 10)).toThrow("firstName is required");
  });

  it("applies the same type and length rules", () => {
    expect(status(() => requiredText(5, "firstName", 10))).toBe(400);
    expect(status(() => requiredText("а".repeat(11), "firstName", 10))).toBe(400);
  });
});
