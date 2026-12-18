import { timingSafeEqual } from "node:crypto";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { User } from "@ttrpg-club/shared";
import { ddb, Tables } from "../../lib/dynamo.js";
import { HttpError, json } from "../../lib/response.js";
import { parseJsonBody } from "../../lib/request.js";
import {
  formatTelegramDisplayName,
  verifyTelegramLoginWidget,
  type TelegramLoginWidgetUser,
} from "../../lib/telegramAuth.js";
import { signSession } from "../../lib/session.js";
import { getUser } from "../../lib/users.js";
import { isAdminId } from "../../lib/auth.js";
import { getClubChatId, isClubChatMember } from "../../lib/telegramBot.js";

/**
 * Only sets firstName/lastName/profilePictureUrl on first login (record creation) —
 * a later login must never clobber a bio the user wrote or an avatar they uploaded,
 * even if their Telegram name/photo changed since.
 */
async function loginOrCreateUser(telegramUser: TelegramLoginWidgetUser, options: { dev?: boolean } = {}) {
  const userId = String(telegramUser.id);
  const existing = await ddb.send(
    new GetCommand({ TableName: Tables.users(), Key: { userId } })
  );

  let user = existing.Item as User | undefined;
  if (!user) {
    user = {
      userId,
      firstName: telegramUser.firstName,
      lastName: telegramUser.lastName ?? "",
      telegramOrViberContact: telegramUser.username ? `@${telegramUser.username}` : "",
      roles: ["player"],
      profilePictureUrl: telegramUser.photoUrl,
      createdAt: new Date().toISOString(),
    };
    try {
      // Two first logins at once (a double click on the widget) must not overwrite each
      // other, nor a profile that was saved in between — whoever is second reads the row.
      await ddb.send(
        new PutCommand({ TableName: Tables.users(), Item: user, ConditionExpression: "attribute_not_exists(userId)" })
      );
    } catch (err) {
      if (!(err instanceof ConditionalCheckFailedException)) throw err;
      user = await getUser(userId);
    }
  }

  const displayName = formatTelegramDisplayName({
    firstName: user.firstName,
    lastName: user.lastName || undefined,
    username: telegramUser.username,
  });
  const token = await signSession(userId, displayName, options);
  return { token, user };
}

/**
 * The site's logged-in view is the club's inside: real names instead of nicknames, and
 * comments under sessions. So signing in is for the club — anyone can read the public
 * pages, but an account only exists for someone in the chat. Admins are let through
 * regardless, so nobody can lock themselves out by leaving the chat.
 */
async function assertMayLogIn(telegramUser: TelegramLoginWidgetUser): Promise<void> {
  if (isAdminId(String(telegramUser.id))) return;
  const chatId = await getClubChatId();
  if (!(await isClubChatMember(chatId, telegramUser.id))) {
    throw new HttpError(403, "Only members of the club chat can sign in");
  }
}

export async function loginWithTelegram(event: APIGatewayProxyEventV2) {
  const body = parseJsonBody(event) as Record<string, unknown>;
  const telegramUser = await verifyTelegramLoginWidget(body);
  if (!telegramUser) throw new HttpError(401, "Invalid Telegram login payload");

  await assertMayLogIn(telegramUser);
  const { token, user } = await loginOrCreateUser(telegramUser);
  return json(200, { token, user, isAdmin: isAdminId(user.userId) });
}

/**
 * Dev-only escape hatch: the Telegram Login Widget only works on its registered
 * domain, so it can never authenticate `npm run dev:frontend` on localhost. Gated on
 * DEV_LOGIN_SECRET being set — api.ts only registers this route when that env var is
 * present, and it's deliberately left unset in prod so the route doesn't exist there
 * at all (not just rejected — genuinely absent).
 */
export async function devLogin(event: APIGatewayProxyEventV2) {
  const configuredSecret = process.env.DEV_LOGIN_SECRET;
  if (!configuredSecret) throw new HttpError(404, "Not found");

  const body = parseJsonBody(event) as {
    secret?: string;
    id?: number;
    firstName?: string;
    lastName?: string;
    username?: string;
  };

  const providedSecret = body.secret ?? "";
  const expected = Buffer.from(configuredSecret);
  const provided = Buffer.from(providedSecret);
  const secretMatches =
    expected.length === provided.length && timingSafeEqual(expected, provided);
  if (!secretMatches) throw new HttpError(401, "Invalid dev login secret");

  if (!body.id || !body.firstName) {
    throw new HttpError(400, "id and firstName are required");
  }

  const { token, user } = await loginOrCreateUser(
    {
      id: body.id,
      firstName: body.firstName,
      lastName: body.lastName,
      username: body.username,
    },
    { dev: true } // a dev user isn't in the club chat, so the session must not be re-checked against it
  );
  return json(200, { token, user, isAdmin: isAdminId(user.userId) });
}
