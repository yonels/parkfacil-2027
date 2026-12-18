import { NextResponse } from "next/server";
import { authorizeRemainingRequest, remainingActor } from "@/lib/auth/remainingAuthorization";
import { PERMISSIONS } from "@/lib/auth/permissions.mjs";
import { companyRut, crmIntegrationConfig, crmProposalsUrl, normalizeCrmProposals } from "@/lib/crm/crmProposalsCore.mjs";

// Propuestas del CRM de una empresa (solo Root, SOL-2026-12-18-002), para elegir el
// «N.º de propuesta CRM» al contratar Cupones o Pago liberado. ?companyId= o
// ?parkingId= (Pago liberado se contrata por estacionamiento). El CRM se consulta con
// la clave compartida CRM_INTEGRATION_SECRET; sin configuración se informa y la
// pantalla permite guardar «Sin propuesta en el CRM».

export const dynamic = "force-dynamic";

const fail = (error, status, extra = {}) => NextResponse.json({ error, ...extra }, { status });

export async function GET(request) {
  const authorization = await authorizeRemainingRequest(request, PERMISSIONS.PLATFORM_GLOBAL);
  if (authorization.response) return authorization.response;
  if (!remainingActor(authorization.context)?.isPlatformAdmin) return fail("Solo ParkFacil Root puede consultar las propuestas del CRM.", 403);
  const params = new URL(request.url).searchParams;
  let companyId = String(params.get("companyId") || "").trim();
  const parkingId = String(params.get("parkingId") || "").trim();
  const db = authorization.db;
  if (!companyId && parkingId) {
    const { data: parking } = await db.from("parkings").select("company_id").eq("id", parkingId).maybeSingle();
    companyId = parking?.company_id || "";
  }
  if (!companyId) return fail("Indica la empresa.", 400);
  const { data: company, error } = await db.from("companies").select("id,rut_number,rut_dv").eq("id", companyId).maybeSingle();
  if (error || !company) return fail("Empresa no encontrada.", 404);
  const rut = companyRut(company);
  if (!rut) return NextResponse.json({ data: { configured: true, rut: null, proposals: [], message: "La empresa no tiene RUT registrado: no se pueden buscar sus propuestas en el CRM." } });
  const config = crmIntegrationConfig();
  if (!config) return NextResponse.json({ data: { configured: false, rut, proposals: [], message: "La conexión con el CRM no está configurada." } });
  try {
    const response = await fetch(crmProposalsUrl(config.baseUrl, rut), { headers: { Authorization: `Bearer ${config.secret}` }, cache: "no-store", signal: AbortSignal.timeout(8000) });
    const body = await response.json().catch(() => ({}));
    if (response.status === 400) return NextResponse.json({ data: { configured: true, rut, proposals: [], message: "El RUT registrado de la empresa no es válido: corrígelo para buscar sus propuestas en el CRM." } });
    if (!response.ok) {
      console.error("[crm:propuestas]", response.status, body?.mensaje || "");
      return NextResponse.json({ data: { configured: true, rut, proposals: [], message: "El CRM no respondió la consulta de propuestas." } });
    }
    const proposals = normalizeCrmProposals(body);
    return NextResponse.json({ data: { configured: true, rut, proposals, message: proposals.length ? "" : "El CRM no tiene propuestas para el RUT de esta empresa." } });
  } catch (fetchError) {
    console.error("[crm:propuestas]", fetchError?.name || fetchError);
    return NextResponse.json({ data: { configured: true, rut, proposals: [], message: "No fue posible conectar con el CRM." } });
  }
}
