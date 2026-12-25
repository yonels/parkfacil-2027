// Off Street — Descuentos por locatario en el cobro (SOL-2026-11-12-001, etapa 2).
// El equipo solo envía el id del locatario: el % sale siempre de la base y queda
// dentro del cálculo de cobro firmado (120 s), igual que un cupón.
import { chileToday, storeStatus } from "./storeDiscountCore.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const STORE_DISCOUNT_QUOTE_ERRORS = Object.freeze({
  STORE_DISCOUNT_NOT_FOUND: "El locatario no existe en este estacionamiento.",
  STORE_DISCOUNT_DISABLED: "Los descuentos por locatario no están activados en este estacionamiento.",
  STORE_DISCOUNT_INACTIVE: "El locatario ya no está activo. Elige otro o cobra sin descuento.",
  STORE_DISCOUNT_EXPIRED: "El descuento de este locatario está vencido. Elige otro o cobra sin descuento.",
});

// Locatario vigente del estacionamiento, o un error con el motivo.
export async function loadStoreDiscount(db, storeId, parkingId, now = new Date()) {
  if (!storeId) return null;
  if (!UUID.test(String(storeId))) throw new Error("STORE_DISCOUNT_NOT_FOUND");
  const [store, settings] = await Promise.all([
    db.from("store_discount_stores").select("id,name,category,discount_percent,expires_on,status").eq("id", storeId).eq("parking_id", parkingId).maybeSingle(),
    db.from("store_discount_parking_settings").select("enabled").eq("parking_id", parkingId).maybeSingle(),
  ]);
  if (store.error) throw store.error;
  if (settings.error) throw settings.error;
  if (settings.data?.enabled !== true) throw new Error("STORE_DISCOUNT_DISABLED");
  if (!store.data) throw new Error("STORE_DISCOUNT_NOT_FOUND");
  const status = storeStatus({ active: store.data.status === "ACTIVE", expiresOn: store.data.expires_on }, chileToday(now));
  if (status === "inactive") throw new Error("STORE_DISCOUNT_INACTIVE");
  if (status === "expired") throw new Error("STORE_DISCOUNT_EXPIRED");
  return { id: store.data.id, name: store.data.name, category: store.data.category, percent: Number(store.data.discount_percent) };
}

export async function storeDiscountsEnabled(db, parkingId) {
  const { data, error } = await db.from("store_discount_parking_settings").select("enabled").eq("parking_id", parkingId).maybeSingle();
  if (error) throw error;
  return data?.enabled === true;
}

// Lista del POS: activos y no vencidos, por nombre.
export async function listAvailableStoreDiscounts(db, parkingId, now = new Date()) {
  const { data, error } = await db.from("store_discount_stores").select("id,name,category,discount_percent").eq("parking_id", parkingId).eq("status", "ACTIVE").gte("expires_on", chileToday(now));
  if (error) throw error;
  return (data || []).map((row) => ({ id: row.id, name: row.name, category: row.category, percent: Number(row.discount_percent) })).sort((a, b) => a.name.localeCompare(b.name, "es"));
}

// Hacia abajo, como los cupones porcentuales ($1.990 al 15 % = $298).
export function storeDiscountAmount(subtotal, percent) {
  return Math.floor(Number(subtotal) * Number(percent) / 100);
}

// Campos del cálculo firmado; sin locatario no se agrega ninguno.
export function storeDiscountSnapshotFields(store) {
  return store ? { storeDiscountId: store.id, storeDiscountName: store.name, storeDiscountCategory: store.category, storeDiscountPercent: store.percent } : {};
}

export function storeDiscountFromSnapshot(snapshot) {
  if (!snapshot?.storeDiscountId) return null;
  return { id: snapshot.storeDiscountId, name: snapshot.storeDiscountName, category: snapshot.storeDiscountCategory, percent: Number(snapshot.storeDiscountPercent) };
}

// Columnas de parking_stays. Sin locatario no se agrega ninguna: los demás cobros
// no dependen de esta migración.
export function storeDiscountStayColumns(snapshot) {
  const store = storeDiscountFromSnapshot(snapshot);
  return store ? { store_discount_store_id: store.id, store_discount_name: store.name, store_discount_category: store.category, store_discount_percent: store.percent } : {};
}
