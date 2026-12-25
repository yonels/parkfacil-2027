import "server-only";
import { NextResponse } from "next/server";
import { authorizeRemainingRequest } from "@/lib/auth/remainingAuthorization";
import { requireProduct } from "@/lib/auth/apiAuthorizationCore.mjs";
import { AuthorizationError } from "@/lib/auth/contextCore.mjs";
import { authorizationErrorResponse } from "@/lib/auth/apiAuthorization";
import { PERMISSIONS, PRODUCTS, ROLES } from "@/lib/auth/permissions.mjs";
import { fetchAllRows } from "@/lib/reports/engine/fetchAll.mjs";
import { storeFromDb } from "./storeDiscountCore.mjs";

// Off Street — Descuentos por locatario (SOL-2026-11-12-001). El administrador de
// la empresa activa el módulo y gestiona los locatarios; Root activa y consulta.
// El operador no accede a esta API. Cada función SQL vuelve a verificar el rol.
const STORAGE_MISSING = new Set(["42P01", "PGRST205", "42883", "PGRST202"]);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function fail(message, status = 400, extra = {}) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

// mode "admin": solo company_admin. mode "read": además Root (empresa con ?companyId=).
export async function authorizeStoreDiscounts(request, mode) {
  const authorization = await authorizeRemainingRequest(request, PERMISSIONS.PARKINGS_READ);
  if (authorization.response) return { response: authorization.response };
  const { context, db } = authorization;
  const isRoot = context.role === ROLES.PLATFORM_ADMIN;
  const forbidden = { response: fail("Solo el administrador de la empresa gestiona los descuentos por locatario.", 403, { code: "STORE_DISCOUNT_FORBIDDEN" }) };
  if (isRoot) {
    if (mode === "admin") return forbidden;
    return { db, isRoot, actorId: context.userId, companyId: String(new URL(request.url).searchParams.get("companyId") || "").trim() || null };
  }
  if (context.role !== ROLES.COMPANY_ADMIN || !context.companyId) return forbidden;
  try {
    requireProduct(context, PRODUCTS.OFF_STREET);
  } catch (error) {
    if (error instanceof AuthorizationError) return { response: authorizationErrorResponse(request, error, context) };
    throw error;
  }
  return { db, isRoot, actorId: context.userId, companyId: context.companyId };
}

export function storageMissing(error) {
  return STORAGE_MISSING.has(error?.code);
}

const RPC_MESSAGES = {
  STORE_DISCOUNT_FORBIDDEN: [403, "Solo el administrador de la empresa gestiona los descuentos por locatario."],
  STORE_DISCOUNT_PARKING_NOT_FOUND: [404, "Estacionamiento no encontrado."],
  STORE_DISCOUNT_NOT_FOUND: [404, "No se encontró el locatario."],
  STORE_DISCOUNT_CONFLICT: [409, "Otra persona modificó este locatario mientras lo editabas. Actualiza antes de guardar."],
  STORE_DISCOUNT_EXPIRY_PAST: [400, "La fecha de expiración no puede ser anterior a hoy."],
  store_discount_stores_name_uidx: [409, "Ya existe un locatario con ese nombre en este estacionamiento."],
};

export function rpcFailure(error, fallback) {
  if (storageMissing(error)) return fail("Descuentos por locatario aún no está habilitado en la base (migración pendiente).", 503, { code: "STORE_DISCOUNT_STORAGE_PENDING" });
  const code = Object.keys(RPC_MESSAGES).find((key) => String(error?.message || "").includes(key));
  if (code) return fail(RPC_MESSAGES[code][1], RPC_MESSAGES[code][0], { code: code === "store_discount_stores_name_uidx" ? "STORE_DISCOUNT_DUPLICATE" : code });
  console.error("[store-discounts]", error?.code, error?.message);
  return fail(fallback, 500, { code: "STORE_DISCOUNT_FAILED" });
}

// Estacionamientos Off Street activos de la empresa, con su activación.
export async function listStoreDiscountParkings(db, companyId) {
  const [parkings, settings] = await Promise.all([
    db.from("parkings").select("id,code,name").eq("company_id", companyId).eq("type", "OFF_STREET").eq("status", "ACTIVE").order("name"),
    db.from("store_discount_parking_settings").select("parking_id,enabled,updated_at,updated_by_email").eq("company_id", companyId),
  ]);
  if (parkings.error) throw parkings.error;
  if (settings.error) throw settings.error;
  const byParking = new Map((settings.data || []).map((row) => [row.parking_id, row]));
  return (parkings.data || []).map((parking) => {
    const row = byParking.get(parking.id);
    return { ...parking, enabled: row?.enabled === true, updatedAt: row?.updated_at || null, updatedByEmail: row?.updated_by_email || "" };
  });
}

export async function listStores(db, companyId) {
  const rows = await fetchAllRows(() => db.from("store_discount_stores").select("id,parking_id,name,category,discount_percent,expires_on,status,created_at,created_by_email,updated_at,updated_by_email")
    .eq("company_id", companyId).order("name").order("id"), { max: 20000 });
  return rows.map(storeFromDb);
}
