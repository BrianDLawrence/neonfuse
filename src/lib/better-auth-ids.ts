import { ObjectId } from "mongodb";

type BetterAuthIdMatch = { $in: Array<string | ObjectId> };

/**
 * Better Auth's Mongo adapter stores user references (`account.userId`,
 * `session.userId`, and the user's own `_id`) as ObjectIds, while the session
 * API and our own code carry them as strings. A plain string filter never
 * matches, so queries against Better Auth collections match both forms.
 */
export function betterAuthIdMatch(ids: readonly string[]): BetterAuthIdMatch {
  const values: Array<string | ObjectId> = [];

  for (const id of new Set(ids)) {
    values.push(id);

    if (/^[0-9a-f]{24}$/i.test(id)) {
      values.push(new ObjectId(id));
    }
  }

  return { $in: values };
}

/** A Better Auth reference read from Mongo, as the string the rest of the app uses. */
export function betterAuthIdToString(id: string | ObjectId): string {
  return typeof id === "string" ? id : id.toHexString();
}
