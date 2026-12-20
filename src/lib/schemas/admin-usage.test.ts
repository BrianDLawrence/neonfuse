import { describe, expect, it } from "vitest";
import { parseAdminUsageQuery } from "./admin-usage";

const parse = (query: string) => parseAdminUsageQuery(new URL(`http://localhost/api/admin/usage${query}`));

describe("adminUsageQuerySchema", () => {
  it("defaults to 30 days", () => {
    expect(parse("").data).toEqual({ range: "30d" });
  });

  it.each(["7d", "30d", "90d"])("accepts %s", (range) => {
    expect(parse(`?range=${range}`).data).toEqual({ range });
  });

  it.each(["365d", "all", "", "7D", "1e9d"])("rejects %j", (range) => {
    expect(parse(`?range=${encodeURIComponent(range)}`).success).toBe(false);
  });

  it("uses the first of repeated values and ignores unknown parameters", () => {
    expect(parse("?range=7d&range=90d&from=2020-01-01").data).toEqual({ range: "7d" });
  });
});
