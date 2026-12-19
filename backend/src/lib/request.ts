import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { HttpError } from "./response.js";

/**
 * The request's JSON body, as an object. An empty body counts as `{}`; anything that
 * isn't a JSON object — broken JSON, `null`, a bare number, an array — is the client's
 * mistake and answers 400, rather than crashing the handler into a 500.
 *
 * Typed `any` on purpose, as `JSON.parse` is: each handler asserts the shape it expects
 * (`as { text?: string }`), and reads the text fields through the helpers below, because
 * nothing here knows what a client really sent.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseJsonBody(event: APIGatewayProxyEventV2): any {
  const raw = event.body;
  if (raw === undefined || raw === null || raw.trim() === "") return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "Request body must be a JSON object");
  }
  return parsed;
}

/**
 * A text field the client may leave out. Absent (or null) gives `undefined`; a string is
 * trimmed and returned — possibly "", which a caller can treat as "clear this". Anything
 * that isn't a string, or is longer than `maxLength` once trimmed, is a 400.
 */
export function optionalText(value: unknown, field: string, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new HttpError(400, `${field} must be a string`);
  const text = value.trim();
  if (text.length > maxLength) throw new HttpError(400, `${field} must be at most ${maxLength} characters`);
  return text;
}

/** Like optionalText, but the field has to be there and not blank. */
export function requiredText(value: unknown, field: string, maxLength: number): string {
  const text = optionalText(value, field, maxLength);
  if (!text) throw new HttpError(400, `${field} is required`);
  return text;
}
