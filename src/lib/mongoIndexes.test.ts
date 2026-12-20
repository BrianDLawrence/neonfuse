import type { Db } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { ensureAdminReadIndexes } from "@/lib/mongoIndexes";

function fakeDb(createIndex: (keys: Record<string, number>) => Promise<string>) {
  const created: Array<{ collection: string; keys: Record<string, number> }> = [];
  const db = {
    collection: (collection: string) => ({
      createIndex: (keys: Record<string, number>) => {
        created.push({ collection, keys });
        return createIndex(keys);
      }
    })
  };
  return { db: db as unknown as Db, created };
}

describe("ensureAdminReadIndexes", () => {
  it("retries after a failed build, then builds once", async () => {
    const failing = fakeDb(() => Promise.reject(new Error("build failed")));
    await expect(ensureAdminReadIndexes(failing.db)).rejects.toThrow("build failed");

    const working = fakeDb(vi.fn(() => Promise.resolve("ok")));
    await ensureAdminReadIndexes(working.db);
    await ensureAdminReadIndexes(working.db);

    expect(working.created).toEqual([
      { collection: "matches", keys: { createdAt: 1, mode: 1, accountId: 1 } },
      { collection: "duel_results", keys: { createdAt: 1, mode: 1 } },
      { collection: "party_series", keys: { createdAt: 1 } },
      { collection: "player_profiles", keys: { createdAt: 1 } },
      { collection: "player_profiles", keys: { lastSeenAt: 1 } }
    ]);
  });
});
