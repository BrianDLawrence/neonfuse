import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { getAdminAccess, reportAdminPageAccess } from "@/lib/admin-access";

// Read per request (it depends on the session cookie), never cached or
// prerendered. There is deliberately no loading.tsx above this page: a streamed
// boundary could commit a 200 before notFound() runs.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false }
};

export default async function AdminPage() {
  const access = await getAdminAccess(await headers());
  reportAdminPageAccess(access);

  // Signed out, not allowlisted, or the allowlist unset: the same 404 as any
  // unknown path, so the page never confirms that it exists.
  if (!access.ok) {
    notFound();
  }

  return <AdminDashboard />;
}
