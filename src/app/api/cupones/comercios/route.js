import { NextResponse } from "next/server";
import { authorizeRemainingRequest, remainingActor } from "@/lib/auth/remainingAuthorization";
import { PERMISSIONS } from "@/lib/auth/permissions.mjs";
import { COUPONS_DISABLED_ERROR, couponsEnabled } from "@/lib/cupones/couponsAvailability.mjs";
import { couponsActiveForCompany } from "@/lib/cupones/couponModuleServer";
import { COUPON_MODULE_INACTIVE_ERROR } from "@/lib/cupones/couponModuleCore.mjs";
import { findMerchantByName, nextMerchantCode, normalizeStoreName } from "@/lib/cupones/couponQuickCreate.mjs";
const clean = (value) => String(value || "").trim();
const map = (row) => ({ id: row.id, companyId: row.company_id, companyName: row.companies?.trade_name || row.companies?.business_name || row.company_id, code: row.code, name: row.name, contactName: row.contact_name, contactEmail: row.contact_email, status: row.status });

export async function GET(request) {
  if (!couponsEnabled()) return NextResponse.json(COUPONS_DISABLED_ERROR, { status: 403 });
  const auth = await authorizeRemainingRequest(request, PERMISSIONS.COUPONS_READ); if (auth.response) return auth.response;
  const actor = remainingActor(auth.context);
  let query = auth.db.from("coupon_merchants").select("*,companies(business_name,trade_name)").eq("status", "ACTIVE").order("name");
  if (!actor.isPlatformAdmin) query = query.eq("company_id", actor.companyId);
  const { data, error } = await query;
  return error ? NextResponse.json({ error: "No fue posible cargar las tiendas." }, { status: 503 }) : NextResponse.json({ data: (data || []).map(map) });
}

export async function POST(request) {
  if (!couponsEnabled()) return NextResponse.json(COUPONS_DISABLED_ERROR, { status: 403 });
  const auth = await authorizeRemainingRequest(request, PERMISSIONS.COUPONS_MANAGE); if (auth.response) return auth.response;
  const actor = remainingActor(auth.context); const input = await request.json();
  const companyId = actor.isPlatformAdmin ? clean(input.companyId) : actor.companyId;
  // Registro automático (SOL-2026-12-18-002): basta el nombre. El código interno se
  // asigna solo (TDA-001…) y, si la tienda ya existe con ese nombre, se devuelve esa.
  const name = normalizeStoreName(input.name);
  if (!companyId || !name) return NextResponse.json({ error: "Empresa y nombre de tienda son obligatorios." }, { status: 400 });
  const company = await auth.db.from("companies").select("id").eq("id", companyId).eq("status", "active").eq("relationship_type", "client").maybeSingle();
  if (company.error || !company.data) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });
  if (!(await couponsActiveForCompany(auth.db, companyId))) return NextResponse.json({ error: COUPON_MODULE_INACTIVE_ERROR.error, code: COUPON_MODULE_INACTIVE_ERROR.code }, { status: 403 });
  const existing = await auth.db.from("coupon_merchants").select("*,companies(business_name,trade_name)").eq("company_id", companyId);
  if (existing.error) return NextResponse.json({ error: "No fue posible registrar la tienda." }, { status: 503 });
  const rows = existing.data || [];
  const same = findMerchantByName(rows.filter((row) => row.status === "ACTIVE").map((row) => ({ ...row, companyId: row.company_id })), name);
  if (same) return NextResponse.json({ data: map(same), existing: true });
  const contactEmail = clean(input.contactEmail).toLowerCase() || null;
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) return NextResponse.json({ error: "El correo de la tienda no es válido." }, { status: 400 });
  const requested = clean(input.code).toUpperCase();
  const taken = rows.map((row) => row.code);
  let code = requested || nextMerchantCode(taken);
  let data = null; let error = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    ({ data, error } = await auth.db.from("coupon_merchants").insert({ company_id: companyId, code, name, contact_name: clean(input.contactName), contact_email: contactEmail }).select("*,companies(business_name,trade_name)").single());
    if (error?.code !== "23505" || requested) break;
    taken.push(code); code = nextMerchantCode(taken);
  }
  if (error?.code === "23505") return NextResponse.json({ error: "La tienda ya esta registrada para esta empresa." }, { status: 409 });
  return error ? NextResponse.json({ error: "No fue posible registrar la tienda." }, { status: 503 }) : NextResponse.json({ data: map(data) }, { status: 201 });
}
