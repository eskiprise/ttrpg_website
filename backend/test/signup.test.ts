import { describe, expect, it } from "vitest";
import type { SignupRequest } from "@ttrpg-club/shared";
import { call, useBackendFakes } from "./harness";

const { db } = useBackendFakes();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const submit = (body: unknown) => call("POST /signup", { body });

describe("POST /signup", () => {
  it("stores a pending request and confirms it — no login needed", async () => {
    const res = await submit({ firstName: "  Іра ", lastName: " Нова ", telegramOrViberContact: " @ira " });

    expect(res.status).toBe(201);
    const [row] = db.rows<SignupRequest>("signup_requests");
    expect(row).toMatchObject({ firstName: "Іра", lastName: "Нова", telegramOrViberContact: "@ira", status: "PENDING" });
    expect(row.requestId).toMatch(UUID);
    expect(Date.parse(row.createdAt)).not.toBeNaN();
  });

  it("takes a phone number instead of a Telegram contact", async () => {
    const res = await submit({ firstName: "Іра", phone: "+380 (67) 123-45-67" });
    expect(res.status).toBe(201);
    expect(db.rows<SignupRequest>("signup_requests")[0]).toMatchObject({ phone: "+380 (67) 123-45-67" });
  });

  it("leaves out optional fields that were blank", async () => {
    await submit({ firstName: "Іра", lastName: "  ", telegramOrViberContact: "@ira", phone: "" });
    const [row] = db.rows<SignupRequest>("signup_requests");
    expect(row).not.toHaveProperty("lastName");
    expect(row).not.toHaveProperty("phone");
  });

  it("requires a first name", async () => {
    expect((await submit({ telegramOrViberContact: "@ira" })).status).toBe(400);
    expect((await submit({ firstName: "   ", telegramOrViberContact: "@ira" })).status).toBe(400);
    expect(db.rows("signup_requests")).toEqual([]);
  });

  it("requires some way to reach the person", async () => {
    const res = await submit({ firstName: "Іра" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/telegramOrViberContact or phone/);
  });

  it.each(["0671234567", "+380671234567", "067 123 45 67", "(044) 123-45-67"])("accepts the phone format %s", async (phone) => {
    expect((await submit({ firstName: "Іра", phone })).status).toBe(201);
  });

  it.each(["abc", "123", "+1234567890123456", "12-ab-34567", "067*123*45*67"])("rejects the phone %s", async (phone) => {
    const res = await submit({ firstName: "Іра", phone });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Invalid phone number");
  });

  describe("field limits — every stored row also pings the admins on Telegram", () => {
    const ok = { firstName: "Іра", telegramOrViberContact: "@ira" };

    it.each([
      ["firstName", 100],
      ["lastName", 100],
      ["telegramOrViberContact", 100],
    ])("%s: %i characters are fine, one more is not", async (field, limit) => {
      expect((await submit({ ...ok, [field]: "я".repeat(limit) })).status).toBe(201);
      const tooLong = await submit({ ...ok, [field]: "я".repeat(limit + 1) });
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.error).toBe(`${field} must be at most ${limit} characters`);
    });

    it("phone: 40 characters are fine, 41 are not", async () => {
      const phone = (length: number) => "1234567890".padEnd(length, "-"); // ten digits, then separators
      expect((await submit({ firstName: "Іра", phone: phone(40) })).status).toBe(201);
      const tooLong = await submit({ firstName: "Іра", phone: phone(41) });
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.error).toBe("phone must be at most 40 characters");
    });

    it("counts a field's length after trimming, so padding does not count", async () => {
      expect((await submit({ ...ok, firstName: `  ${"я".repeat(100)}  ` })).status).toBe(201);
    });

    it.each(["firstName", "lastName", "telegramOrViberContact", "phone"])("%s must be text, whatever else a client sends", async (field) => {
      for (const wrong of [123, true, ["a"], { a: 1 }]) {
        const res = await submit({ ...ok, [field]: wrong });
        expect(res.status, `${field}=${JSON.stringify(wrong)}`).toBe(400);
        expect(res.body.error).toBe(`${field} must be a string`);
      }
    });

    it("stores nothing for a rejected request", async () => {
      await submit({ firstName: "я".repeat(5000), telegramOrViberContact: "@ira" });
      expect(db.rows("signup_requests")).toEqual([]);
    });
  });
});
