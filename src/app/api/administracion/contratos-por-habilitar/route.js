import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabaseServer";
import { loadPendingContracts } from "@/lib/crm/crmContractsServer";
import { authorizeApiRequest, authorizationErrorResponse } from "@/lib/auth/apiAuthorization";
import { requirePlatformAdmin } from "@/lib/auth/apiAuthorizationCore.mjs";

export const dynamic = "force-dynamic";

// «Por habilitar» de Configurar empresa (SOL-2026-12-24-002). Exclusivo de
// Root; solo lectura, la clave del CRM nunca llega al navegador.
export async function GET(request) {
  const authorization = await authorizeApiRequest(request);
  if (authorization.response) return authorization.response;
  try {
    requirePlatformAdmin(authorization.context);
    return NextResponse.json({ data: await loadPendingContracts(getSupabaseAdminClient()) });
  } catch (error) {
    if (error?.status) return authorizationErrorResponse(request, error, authorization.context);
    console.error("[company-setup:contracts]", { code: error?.code, message: error?.message });
    return NextResponse.json({ error: "No fue posible cargar los contratos por habilitar.", code: "PENDING_CONTRACTS_READ_FAILED" }, { status: 500 });
  }
}
