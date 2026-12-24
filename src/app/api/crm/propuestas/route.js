import { NextResponse } from "next/server";
import { authorizeRemainingRequest, remainingActor } from "@/lib/auth/remainingAuthorization";
import { PERMISSIONS } from "@/lib/auth/permissions.mjs";
import { fetchCrmProposalsForCompany } from "@/lib/crm/crmProposalsServer";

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
  const result = await fetchCrmProposalsForCompany(db, companyId);
  if (!result.found) return fail("Empresa no encontrada.", 404);
  const { configured, rut, proposals, message } = result;
  return NextResponse.json({ data: { configured, rut, proposals, message } });
}
