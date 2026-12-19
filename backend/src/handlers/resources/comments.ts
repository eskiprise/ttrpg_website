import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { ulid } from "ulid";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { GameComment, PublicGameComment } from "@ttrpg-club/shared";
import { ddb, Tables } from "../../lib/dynamo.js";
import { requireAdmin, requireAuth } from "../../lib/auth.js";
import { HttpError, json } from "../../lib/response.js";
import { parseJsonBody, requiredText } from "../../lib/request.js";
import { viewerFor } from "../../lib/settings.js";
import { getNicknamer } from "../../lib/nicknames.js";

const MAX_COMMENT_LENGTH = 2000;

export async function listComments(
  event: APIGatewayProxyEventV2
) {
  const pollId = event.pathParameters?.pollId;
  if (!pollId) throw new HttpError(400, "Missing pollId");

  const { anonymize, loggedIn } = await viewerFor(event);
  const result = await ddb.send(
    new QueryCommand({
      TableName: Tables.gameComments(),
      KeyConditionExpression: "pollId = :pollId",
      ExpressionAttributeValues: { ":pollId": pollId },
      ScanIndexForward: true,
    })
  );
  const comments = (result.Items ?? []) as GameComment[];
  if (loggedIn) return json(200, { comments });

  // A guest never gets the author's id (a Telegram user id) — and if the names are being
  // anonymized, the nickname replaces the name, which the id would give away.
  const nickname = anonymize ? await getNicknamer() : null;
  const forGuest: PublicGameComment[] = comments.map(({ userId, ...rest }) => ({
    ...rest,
    displayName: nickname ? nickname(userId) : rest.displayName,
  }));
  return json(200, { comments: forGuest });
}

export async function postComment(
  event: APIGatewayProxyEventV2
) {
  const auth = await requireAuth(event);
  const pollId = event.pathParameters?.pollId;
  if (!pollId) throw new HttpError(400, "Missing pollId");

  const body = parseJsonBody(event) as { text?: string };
  const text = requiredText(body.text, "text", MAX_COMMENT_LENGTH);

  // A comment belongs to a game that exists — otherwise any logged-in user could write
  // rows under made-up game ids that nothing would ever show or clean up.
  const game = await ddb.send(new GetCommand({ TableName: Tables.telegramRatingPolls(), Key: { pollId } }));
  if (!game.Item) throw new HttpError(404, "Game not found");

  const comment: GameComment = {
    commentId: ulid(),
    pollId,
    userId: auth.userId,
    displayName: auth.displayName,
    text,
    createdAt: new Date().toISOString(),
  };

  await ddb.send(new PutCommand({ TableName: Tables.gameComments(), Item: comment }));
  return json(201, { comment });
}

export async function deleteComment(
  event: APIGatewayProxyEventV2
) {
  await requireAdmin(event);
  const pollId = event.pathParameters?.pollId;
  const commentId = event.pathParameters?.commentId;
  if (!pollId || !commentId) throw new HttpError(400, "Missing pollId or commentId");

  await ddb.send(
    new DeleteCommand({
      TableName: Tables.gameComments(),
      Key: { pollId, commentId },
    })
  );
  return json(204, {});
}
