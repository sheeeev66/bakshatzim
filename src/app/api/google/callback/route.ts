import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/config";
import { completeConnect } from "@/lib/connection";
import { getDeps } from "@/lib/deps";
import { log } from "@/lib/log";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

const to = (path: string) => NextResponse.redirect(new URL(path, appUrl()), { status: 303 });

// Google redirects the admin's browser here. The session cookie (SameSite=Lax) identifies the admin,
// and the single-use `state` row must have been issued to that same admin.
export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return to("/login");
  if (user.role !== "admin") return to("/my");

  const p = req.nextUrl.searchParams;
  if (p.get("error")) return to("/admin/settings?n=connect_denied");
  const state = p.get("state");
  const code = p.get("code");
  if (!state || !code) return to("/admin/settings?n=connect_failed");
  try {
    await completeConnect(getDeps(), user, { state, code });
  } catch {
    log("google.connect_failed"); // error details can echo provider responses; keep them out of logs
    return to("/admin/settings?n=connect_failed");
  }
  return to("/admin/settings?n=connected");
}
