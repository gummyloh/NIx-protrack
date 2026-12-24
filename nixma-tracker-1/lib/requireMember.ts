import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { UserRole } from "@/lib/internalAuth";

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://iszsyffdxvgdpbulujfa.supabase.co";

/**
 * Server-only gate for every route that spends money on AI. Checks that the
 * token is a real, current login, that the account is approved, and that it
 * may open this project. Checking only that a token was *sent* is not
 * enough: any made-up text would pass and run up the Anthropic bill.
 *
 * Returns a ready-to-send error response, or null when the caller may go on.
 */
export async function requireProjectMember(
  token: string,
  projectId: string,
  anonKey: string,
  roles?: UserRole[]
): Promise<NextResponse | null> {
  const deny = (error: string, status: number) =>
    NextResponse.json({ ok: false, error }, { status });

  const client = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema: "nixma" },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: auth, error: authErr } = await client.auth.getUser(token);
  if (authErr || !auth.user) {
    return deny("Your session expired. Please sign in again.", 401);
  }

  const { data: profile } = await client
    .from("profiles")
    .select("approved, role")
    .eq("id", auth.user.id)
    .maybeSingle();
  if (!profile?.approved) return deny("Your account isn't approved yet.", 403);
  if (roles && !roles.includes(profile.role as UserRole)) {
    return deny("Your role can't use this.", 403);
  }

  const { data: allowed, error: accessErr } = await client.rpc("can_i_access_project", {
    p_project_id: projectId,
  });
  if (accessErr || !allowed) return deny("You don't have access to this project.", 403);
  return null;
}
