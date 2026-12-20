import { guardAdminRequest, adminJson, adminNotFound } from "@/lib/admin-api";
import { getAdminHealth } from "@/lib/admin-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

// Owner-only health for the /admin screen: web checks, the realtime service's
// public /health (fetched server-side from an env URL), and Mongo size/counts.
export async function GET(request: Request) {
  const refused = await guardAdminRequest(request);

  if (refused) {
    return refused;
  }

  return adminJson(await getAdminHealth());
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
