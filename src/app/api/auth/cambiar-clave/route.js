import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { authorizationErrorResponse } from "@/lib/auth/apiAuthorization";
import { getAuthenticatedContext } from "@/lib/auth/authenticatedContext";
import { changeTemporaryPassword } from "@/lib/auth/changePasswordCore.mjs";
import { getSupabaseAdminClient } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

// Cliente aparte: iniciar sesión con el cliente administrador cambiaría su identidad.
async function isCurrentPassword(email, password) {
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (data?.session) await client.auth.signOut({ scope: "local" });
  return !error;
}

// No usa authorizeApiRequest: esa función rechaza justamente a quien aún debe cambiar su clave.
export async function POST(request) {
  let context;
  try { context = await getAuthenticatedContext(request); } catch (error) { return authorizationErrorResponse(request, error); }
  const input = await request.json().catch(() => ({}));
  const result = await changeTemporaryPassword({ db: getSupabaseAdminClient(), context, password: String(input?.password || ""), isCurrentPassword });
  return NextResponse.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
}
