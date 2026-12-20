import { getAdminAccess, mayBeAdminRequest } from "@/lib/admin-access";
import { enforceRateLimit } from "@/lib/rate-limit";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * The one answer every refused admin API request gets, whatever the reason:
 * signed out, not allowlisted, allowlist unset, wrong method, or cross-site.
 */
export function adminNotFound(): Response {
  return new Response(null, { status: 404, headers: NO_STORE });
}

/**
 * Runs before any admin API work. Returns the response to send when the caller
 * is refused, or null when an allowlisted owner may continue. Order matters:
 * cross-site and cookie-less requests stop before the rate limit and the
 * session lookup, so they cost nothing and never see anything but a 404.
 */
export async function guardAdminRequest(request: Request): Promise<Response | null> {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return adminNotFound();
  }

  if (!mayBeAdminRequest(request.headers)) {
    return adminNotFound();
  }

  const limited = await enforceRateLimit(request, "adminRead");

  if (limited) {
    return limited;
  }

  const access = await getAdminAccess(request.headers);
  return access.ok ? null : adminNotFound();
}

export function adminJson(body: unknown): Response {
  return Response.json(body, { headers: NO_STORE });
}
