import { NextResponse } from "next/server";
import { adminJson, adminNotFound, guardAdminRequest } from "@/lib/admin-api";
import { getAdminUsage } from "@/lib/admin-usage-queries";
import { tryGetMongoDb } from "@/lib/mongodb";
import { ensureAdminReadIndexes } from "@/lib/mongoIndexes";
import { parseAdminUsageQuery } from "@/lib/schemas/admin-usage";
import { reportOperationalError } from "@/lib/server-observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Owner-only usage aggregates for the /admin screen: daily counters from
// usage_daily plus counts grouped from the game's own collections. Counts and
// UTC day keys only; never IDs, names or error text.
export async function GET(request: Request) {
  const refused = await guardAdminRequest(request);

  if (refused) {
    return refused;
  }

  const query = parseAdminUsageQuery(new URL(request.url));

  if (!query.success) {
    return NextResponse.json(
      { ok: false, error: "Choose a range of 7d, 30d or 90d." },
      { status: 400, headers: NO_STORE }
    );
  }

  const { db, mongo } = await tryGetMongoDb();

  if (!db) {
    return NextResponse.json(
      {
        ok: false,
        error: mongo === "not-configured" ? "The database is not configured." : "The database is unavailable.",
        mongo
      },
      { status: 503, headers: NO_STORE }
    );
  }

  try {
    await ensureAdminReadIndexes(db);
  } catch (error) {
    // Without the indexes the reads still work, only slower; carry on.
    reportOperationalError(
      { service: "web", event: "usage.indexes.failed", summary: "Admin usage read indexes could not be built" },
      error
    );
  }

  return adminJson(await getAdminUsage(db, query.data.range));
}

// Without these, Next answers other methods with 405 (and OPTIONS with an Allow
// list), which would reveal that the route exists. Every method gets the same
// 404 as a refused GET.
function notFound() {
  return adminNotFound();
}

export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const OPTIONS = notFound;
