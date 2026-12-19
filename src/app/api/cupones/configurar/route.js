import { NextResponse } from "next/server";
import { authorizeRemainingRequest, remainingActor } from "@/lib/auth/remainingAuthorization";
import { PERMISSIONS } from "@/lib/auth/permissions.mjs";
import { COUPONS_DISABLED_ERROR, couponsEnabled } from "@/lib/cupones/couponsAvailability.mjs";
import { contractFromDb, moduleFromDb } from "@/lib/cupones/couponModuleCore.mjs";
import { buildCouponSetup, stepsForRole } from "@/lib/cupones/couponSetupCore.mjs";

// «Configurar cupones» (SOL-2026-12-18-002): árbol Empresa → Tiendas con los 6 pasos.
// Root ve todas las empresas cliente activas y los 6 pasos; el administrador del
// cliente, solo su empresa y los pasos 5 y 6 (sin importes del contrato). Solo lectura.

export const dynamic = "force-dynamic";

const fail = (error, status) => NextResponse.json({ error }, { status });

export async function GET(request) {
  const auth = await authorizeRemainingRequest(request, PERMISSIONS.COUPONS_READ);
  if (auth.response) return auth.response;
  const actor = remainingActor(auth.context);
  const isRoot = actor.isPlatformAdmin === true;
  if (!isRoot && !couponsEnabled()) return NextResponse.json(COUPONS_DISABLED_ERROR, { status: 403 });
  if (!isRoot && !actor.companyId) return fail("No tienes acceso a los cupones.", 403);
  const { db } = auth;
  const scope = (query, column = "company_id") => (isRoot ? query : query.eq(column, actor.companyId));
  const [companies, modules, contracts, merchants, coupons] = await Promise.all([
    scope(db.from("companies").select("id,business_name,trade_name,rut_number,rut_dv,enabled_products,status,relationship_type").eq("status", "active"), "id").order("trade_name"),
    scope(db.from("coupon_company_modules").select("*")),
    scope(db.from("coupon_module_contracts").select("*").is("superseded_at", null)),
    scope(db.from("coupon_merchants").select("id,company_id,name,contact_email,status")),
    scope(db.from("coupons").select("company_id,merchant_id,redeeming_merchant_id,status,name,benefit_type,benefit_value,valid_from,expires_at,delivered_at,created_at")),
  ]);
  const failed = [companies, modules, contracts, merchants, coupons].find((result) => result.error);
  if (failed) {
    console.error("[cupones:configurar]", failed.error?.code || null, failed.error?.message || failed.error);
    return fail("No fue posible cargar la configuración de cupones.", 503);
  }
  const byCompany = (rows) => rows.reduce((map, row) => map.set(row.company_id, [...(map.get(row.company_id) || []), row]), new Map());
  const moduleBy = new Map((modules.data || []).map((row) => [row.company_id, moduleFromDb(row)]));
  const contractBy = new Map((contracts.data || []).map((row) => [row.company_id, contractFromDb(row)]));
  const merchantsBy = byCompany(merchants.data || []);
  const couponsBy = byCompany(coupons.data || []);
  const list = (companies.data || [])
    .filter((company) => !isRoot || company.relationship_type === "client")
    .map((company) => {
      const setup = buildCouponSetup({ company, module: moduleBy.get(company.id) || null, contract: contractBy.get(company.id) || null, merchants: merchantsBy.get(company.id) || [], coupons: couponsBy.get(company.id) || [] });
      const steps = stepsForRole(setup.steps, isRoot);
      return { ...setup, steps, contract: isRoot ? setup.contract : setup.contract && { reference: setup.contract.reference, startsAt: setup.contract.startsAt, endsAt: setup.contract.endsAt } };
    })
    // Root: primero las que tienen Off Street; las demás quedan al final (paso 1 en falta).
    .sort((a, b) => Number(b.offStreet) - Number(a.offStreet) || a.name.localeCompare(b.name, "es"));
  return NextResponse.json({ data: { isRoot, couponsEnabled: couponsEnabled(), companies: list } });
}
