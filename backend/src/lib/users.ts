import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { User } from "@ttrpg-club/shared";
import { ddb, Tables } from "./dynamo.js";
import { HttpError } from "./response.js";

export async function getUser(userId: string): Promise<User> {
  const result = await ddb.send(
    new GetCommand({ TableName: Tables.users(), Key: { userId } })
  );
  if (!result.Item) throw new HttpError(404, `User ${userId} not found`);
  return result.Item as User;
}

const MAX_WRITE_ATTEMPTS = 4;

/**
 * Changes one user's row without being able to undo somebody else's change to it.
 *
 * The row is read, `change` builds the new version of it, and it is written back only if
 * nobody wrote in between — the `version` it carries is the check. (A blind Put of the
 * whole row, as this used to be, let a profile save made while an admin changed that
 * person's roles bring the old roles back.) When someone did write in between, the row is
 * read again and `change` runs again on the fresh copy, so it has to depend only on its
 * argument. This needs no more than PutItem, which is all the API's role may do.
 */
export async function updateUser(userId: string, change: (current: User) => User): Promise<User> {
  for (let attempt = 1; ; attempt += 1) {
    const current = await getUser(userId);
    const next: User = { ...change(current), userId, version: (current.version ?? 0) + 1 };
    try {
      await ddb.send(
        new PutCommand({
          TableName: Tables.users(),
          Item: next,
          ConditionExpression: current.version === undefined ? "attribute_not_exists(#version)" : "#version = :version",
          ExpressionAttributeNames: { "#version": "version" },
          ...(current.version !== undefined && { ExpressionAttributeValues: { ":version": current.version } }),
        })
      );
      return next;
    } catch (err) {
      if (!(err instanceof ConditionalCheckFailedException)) throw err;
      if (attempt >= MAX_WRITE_ATTEMPTS) throw new HttpError(409, "This profile is being changed at the moment — try again");
    }
  }
}

export function displayName(user: Pick<User, "firstName" | "lastName">): string {
  return `${user.firstName} ${user.lastName}`;
}
