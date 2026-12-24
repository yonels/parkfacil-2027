import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabaseServer";
import { companyForCrm, eventForCrm, isCrmRequestAuthorized, parseRutList, rutKey } from "@/lib/crm/crmCompanyStatusCore.mjs";

// El CRM consulta el estado real de sus empresas por RUT (SOL-2026-12-24-003).
// Es POST para no dejar los RUT en la URL; no modifica nada.
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function POST(request) {
  if (!isCrmRequestAuthorized(request.headers.get("authorization"), process.env.CRM_INTEGRATION_SECRET)) {
    return NextResponse.json({ error: "No autorizado.", code: "UNAUTHORIZED" }, { status: 401, headers });
  }
  const { ruts, error } = parseRutList(await request.json().catch(() => null));
  if (error) return NextResponse.json({ error, code: "VALIDATION_ERROR" }, { status: 400, headers });
  if (!ruts.length) return NextResponse.json({ data: { companies: [], lastEvent: null } }, { headers });
  try {
    const db = getSupabaseAdminClient();
    const result = await db.from("companies").select("id,rut_number,rut_dv,business_name,status,relationship_type").in("rut_number", [...new Set(ruts.map((rut) => rut.number))]);
    if (result.error) throw result.error;
    const wanted = new Set(ruts.map((rut) => rutKey(rut.number, rut.dv)));
    const companies = (result.data || []).filter((row) => wanted.has(rutKey(row.rut_number, row.rut_dv))).map(companyForCrm);
    let lastEvent = null;
    if (ruts.length === 1 && companies[0]) {
      const events = await db.from("company_status_events").select("new_status,reason_code,reason_detail,actor_email,origin,created_at")
        .eq("company_id", companies[0].id).order("created_at", { ascending: false }).limit(1);
      if (events.error) throw events.error;
      lastEvent = eventForCrm(events.data?.[0]);
    }
    return NextResponse.json({ data: { companies, lastEvent } }, { headers });
  } catch (failure) {
    console.error("[integracion:empresas-consulta]", failure?.message || failure);
    return NextResponse.json({ error: "No fue posible consultar las empresas.", code: "COMPANY_LOOKUP_FAILED" }, { status: 503, headers });
  }
}
