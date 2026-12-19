import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { SiteSettings } from "@ttrpg-club/shared";
import { ddb, Tables } from "./dynamo.js";
import { optionalAuth } from "./auth.js";

const SETTINGS_PK = "SETTINGS";

export async function getSettings(): Promise<SiteSettings> {
  const result = await ddb.send(
    new GetCommand({ TableName: Tables.settings(), Key: { pk: SETTINGS_PK } })
  );
  return {
    anonymizeLoggedOutView: result.Item?.anonymizeLoggedOutView ?? true,
  };
}

export async function setAnonymizeToggle(value: boolean): Promise<void> {
  await ddb.send(
    new PutCommand({
      TableName: Tables.settings(),
      Item: { pk: SETTINGS_PK, anonymizeLoggedOutView: value },
    })
  );
}

/**
 * Who is asking, as far as the public endpoints care: whether they are logged in, and so
 * whether they get nicknames (the site-wide toggle is on and they're not logged in).
 * A logged-out visitor never gets other people's Telegram ids, toggle or not — the names
 * may be public, the ids are not needed by anyone who isn't a member.
 */
export async function viewerFor(event: APIGatewayProxyEventV2): Promise<{ loggedIn: boolean; anonymize: boolean }> {
  const [settings, auth] = await Promise.all([getSettings(), optionalAuth(event)]);
  const loggedIn = auth !== null;
  return { loggedIn, anonymize: settings.anonymizeLoggedOutView && !loggedIn };
}

/** Should a caller of a public endpoint see anonymized names? True only when the site-wide toggle is on AND the caller isn't logged in. */
export async function shouldAnonymizeFor(event: APIGatewayProxyEventV2): Promise<boolean> {
  const settings = await getSettings();
  if (!settings.anonymizeLoggedOutView) return false;
  return (await optionalAuth(event)) === null;
}
