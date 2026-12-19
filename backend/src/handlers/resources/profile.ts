import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { requireAuth } from "../../lib/auth.js";
import { HttpError, json } from "../../lib/response.js";
import { optionalText, parseJsonBody } from "../../lib/request.js";
import { getSettings } from "../../lib/settings.js";
import { getUser, updateUser } from "../../lib/users.js";
import { presignImageUpload } from "../../lib/uploads.js";

const MAX_BIO_LENGTH = 2000;
const MAX_CONTACT_LENGTH = 100;
const MAX_PICTURE_URL_LENGTH = 500;

/**
 * Where a profile picture may point. The browser uploads to our own avatars bucket under
 * `avatars/<userId>/<uuid>.<ext>` (see getAvatarUploadUrl) and then saves the CDN URL
 * here — so that is the only kind of address accepted: https, in the member's own folder,
 * on the club's avatar CDN. Anything else would be shown on the public game master pages,
 * and an image hosted elsewhere is a way to see who opens them.
 *
 * AVATAR_CDN_BASE_URL pins the host. Until it is configured the host is not checked, but
 * the https scheme and the exact path shape still are.
 *
 * Returns the URL to store, "" to clear the picture, or undefined to leave it alone.
 */
function checkProfilePicture(value: unknown, userId: string, current: string | undefined): string | undefined {
  const url = optionalText(value, "profilePictureUrl", MAX_PICTURE_URL_LENGTH);
  // Saving the form again with the picture it already has (the Telegram userpic put there
  // at first login, say) is not a change.
  if (url === undefined || url === current) return url;
  if (url === "") return "";

  const reject = () => new HttpError(400, "profilePictureUrl must be a picture uploaded through the site");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw reject();
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) throw reject();

  const base = process.env.AVATAR_CDN_BASE_URL?.replace(/\/+$/, "");
  if (base && !url.startsWith(`${base}/`)) throw reject();

  const folder = `/avatars/${userId}/`;
  if (!parsed.pathname.startsWith(folder) || !/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(parsed.pathname.slice(folder.length))) {
    throw reject();
  }
  return url;
}

export async function getMyProfile(
  event: APIGatewayProxyEventV2
) {
  const auth = await requireAuth(event);
  const user = await getUser(auth.userId);
  // The dashboard's switches need to show what is set right now. They ride along here, for
  // admins only: a new route would need API Gateway changes before the page could use it.
  const settings = auth.isAdmin ? await getSettings() : undefined;
  return json(200, { user, isAdmin: auth.isAdmin, ...(settings && { settings }) });
}

export async function updateMyProfile(
  event: APIGatewayProxyEventV2
) {
  const auth = await requireAuth(event);
  const body = parseJsonBody(event) as {
    bio?: string;
    telegramOrViberContact?: string;
    profilePictureUrl?: string;
  };

  const bio = optionalText(body.bio, "bio", MAX_BIO_LENGTH);
  const contact = optionalText(body.telegramOrViberContact, "telegramOrViberContact", MAX_CONTACT_LENGTH);

  // Only these three fields are ever touched, on a fresh copy of the row — so a change an
  // admin made to the roles a moment ago is not undone by this save.
  const updated = await updateUser(auth.userId, (user) => {
    const picture = checkProfilePicture(body.profilePictureUrl, auth.userId, user.profilePictureUrl);
    return {
      ...user,
      bio: bio ?? user.bio,
      telegramOrViberContact: contact ?? user.telegramOrViberContact,
      // "" removes the picture; undefined (not sent) keeps it.
      profilePictureUrl: picture === undefined ? user.profilePictureUrl : picture || undefined,
    };
  });
  return json(200, { user: updated });
}

export async function getAvatarUploadUrl(
  event: APIGatewayProxyEventV2
) {
  const auth = await requireAuth(event);
  const body = parseJsonBody(event) as { contentType?: string };
  return json(200, await presignImageUpload(`avatars/${auth.userId}`, body.contentType));
}
