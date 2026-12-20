import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { betterAuthIdMatch, betterAuthIdToString } from "@/lib/better-auth-ids";

const HEX = "6aa257b3fd8f442671aa180c";

describe("betterAuthIdMatch", () => {
  it("matches both the string and ObjectId forms of a Better Auth id", () => {
    const { $in } = betterAuthIdMatch([HEX]);

    expect($in).toHaveLength(2);
    expect($in[0]).toBe(HEX);
    expect($in[1]).toBeInstanceOf(ObjectId);
    expect(String($in[1])).toBe(HEX);
  });

  it("keeps non-ObjectId ids as plain strings and drops duplicates", () => {
    expect(betterAuthIdMatch(["auth-user-1", "auth-user-1"])).toEqual({ $in: ["auth-user-1"] });
  });

  it("matches nothing for an empty list", () => {
    expect(betterAuthIdMatch([])).toEqual({ $in: [] });
  });
});

describe("betterAuthIdToString", () => {
  it("returns the hex string for an ObjectId and passes strings through", () => {
    expect(betterAuthIdToString(new ObjectId(HEX))).toBe(HEX);
    expect(betterAuthIdToString("auth-user-1")).toBe("auth-user-1");
  });
});
