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

  // KNOWN ISSUE (code review, 2026-12): nothing caps field lengths, and every stored row
  // fires a Telegram message to the admins (DynamoDB stream → notify_new_signup).
  // Flip to plain `it` when limits are added.
  it.fails("caps the length of every field", async () => {
    const res = await submit({ firstName: "я".repeat(5000), telegramOrViberContact: "@ira" });
    expect(res.status).toBe(400);
  });
});
