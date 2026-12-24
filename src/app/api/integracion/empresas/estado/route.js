import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabaseServer";
import { COMPANY_STATUS_ERRORS } from "@/lib/companyServiceStatus.mjs";
import { isCrmRequestAuthorized, parseCrmStatusChange } from "@/lib/crm/crmCompanyStatusCore.mjs";

// El CRM activa o desactiva una empresa (SOL-2026-12-24-003). Mismo corte y mismo
// historial que Root; queda el correo de quien actuó y el origen CRM.
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function POST(request) {
  if (!isCrmRequestAuthorized(request.headers.get("authorization"), process.env.CRM_INTEGRATION_SECRET)) {
    return NextResponse.json({ error: "No autorizado.", code: "UNAUTHORIZED" }, { status: 401, headers });
  }
  const change = parseCrmStatusChange(await request.json().catch(() => null));
  if (change.error) return NextResponse.json({ error: change.error, code: "VALIDATION_ERROR" }, { status: 400, headers });

  const failed = (detail) => {
    console.error("[integracion:empresas-estado]", detail);
    return NextResponse.json({ error: "No fue posible cambiar el estado de la empresa.", code: "COMPANY_STATUS_FAILED" }, { status: 500, headers });
  };
  try {
    const db = getSupabaseAdminClient();
    // El id mostrado al confirmar debe seguir siendo el de ese RUT.
    const company = await db.from("companies").select("id").eq("id", change.companyId)
      .eq("rut_number", change.rut.number).eq("rut_dv", change.rut.dv).maybeSingle();
    if (company.error) return failed(company.error);
    const known = (code) => NextResponse.json({ error: COMPANY_STATUS_ERRORS[code][1], code }, { status: COMPANY_STATUS_ERRORS[code][0], headers });
    if (!company.data) return known("COMPANY_NOT_FOUND");

    const result = await db.rpc("set_company_service_status", {
      p_company_id: change.companyId,
      p_new_status: change.status,
      p_reason_code: change.reasonCode,
      p_reason_detail: change.reasonDetail,
      p_actor_id: null,
      p_actor_email: change.actorEmail,
      p_origin: "CRM",
    });
    // Ya estaba así: para el CRM es un resultado correcto y permite reintentar.
    if (result.error?.message === "COMPANY_STATUS_UNCHANGED") return NextResponse.json({ data: { status: change.status, changed: false } }, { headers });
    if (result.error) return COMPANY_STATUS_ERRORS[result.error.message] ? known(result.error.message) : failed(result.error);
    return NextResponse.json({ data: { status: change.status, changed: true } }, { headers });
  } catch (failure) {
    return failed(failure?.message || failure);
  }
}
