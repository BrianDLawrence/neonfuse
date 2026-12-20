import { z } from "zod";
import { DEFAULT_USAGE_RANGE, USAGE_RANGES } from "@/lib/admin-usage-types";

/**
 * Query for GET /api/admin/usage. Preset ranges only, so the cost of a read is
 * bounded and the per-instance memo has three keys at most.
 */
export const adminUsageQuerySchema = z.object({
  range: z.enum(USAGE_RANGES).default(DEFAULT_USAGE_RANGE)
});

export type AdminUsageQuery = z.infer<typeof adminUsageQuerySchema>;

/** Reads the query from a URL; a repeated `range` uses the first value. */
export function parseAdminUsageQuery(url: URL) {
  return adminUsageQuerySchema.safeParse({
    range: url.searchParams.get("range") ?? undefined
  });
}
