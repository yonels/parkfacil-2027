import { NextResponse } from "next/server";
import { validateMonthlyFeeInput } from "@/lib/releasedPayment/contractCore.mjs";
import { authorizeCouponModuleRoot, fail, rpcFailure } from "@/lib/cupones/couponModuleRoot";
import { contractFromDb } from "@/lib/cupones/couponModuleCore.mjs";
import { QUICK_CONTRACT_REASON, santiagoToday } from "@/lib/cupones/couponSetupCore.mjs";
import { fetchCrmProposalsForCompany } from "@/lib/crm/crmProposalsServer";

// «Contratar y activar» de Configurar cupones (solo Root, SOL-2026-12-18-002): registra
// la contratación (inicio hoy, 12 meses, propuesta del CRM o sin propuesta, importe
// mensual en UF + IVA) y activa el módulo, con un motivo automático. La referencia
// CUP-AAAA-NNNN la asigna la base. Una propuesta indicada debe existir en el CRM.

export const dynamic = "force-dynamic";

export async function POST(request, { params }) {
  const auth = await authorizeCouponModuleRoot(request);
  if (auth.response) return auth.response;
  const { companyId } = await params;
  const body = await request.json().catch(() => ({}));
  const crmProposalNumber = String(body.crmProposalNumber || "").trim();
  if (crmProposalNumber) {
    const crm = await fetchCrmProposalsForCompany(auth.db, companyId);
    if (!crm.found) return fail("Empresa no encontrada.", 404);
    if (!crm.proposals.some((proposal) => proposal.number === crmProposalNumber)) return fail("La propuesta indicada no está en el CRM para el RUT de esta empresa.", 400, { code: "CRM_PROPOSAL_NOT_FOUND" });
  }
  const validation = validateMonthlyFeeInput({ monthlyFeeUf: body.monthlyFeeUf, termMonths: 12, startsAt: santiagoToday(), crmProposalNumber, reason: QUICK_CONTRACT_REASON });
  if (!validation.ok) return fail("Revisa el importe mensual.", 400, { code: "VALIDATION_ERROR", details: validation.errors });
  const { monthlyFeeUf, baseMonthlyFeeUf, discountNotes, termMonths, startsAt, notes } = validation.value;
  const saved = await auth.db.rpc("coupon_module_save_contract", {
    p_actor_id: auth.actor.id,
    p_company_id: companyId,
    p_input: { monthlyFeeUf, baseMonthlyFeeUf, discountNotes, termMonths, startsAt, contractReference: "", crmProposalNumber, notes },
    p_reason: QUICK_CONTRACT_REASON,
  });
  if (saved.error) return rpcFailure(saved.error, "No fue posible guardar la contratación.");
  const contract = contractFromDb(saved.data);
  const activated = await auth.db.rpc("coupon_module_set_state", { p_actor_id: auth.actor.id, p_company_id: companyId, p_enabled: true, p_reason: QUICK_CONTRACT_REASON });
  if (activated.error) {
    console.error("[cupones:contratar-activar]", activated.error?.code || null, activated.error?.message || activated.error);
    return NextResponse.json({ data: { contract, activated: false }, error: `Contratación ${contract?.contractReference || ""} registrada, pero no fue posible activar el módulo: actívalo desde el paso 4.` }, { status: 207 });
  }
  return NextResponse.json({ data: { contract, activated: true } }, { status: 201 });
}
