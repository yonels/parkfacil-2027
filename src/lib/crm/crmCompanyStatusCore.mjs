// Estado de una empresa pedido desde el CRM (SOL-2026-12-24-003).
// El CRM llama con la misma clave compartida que ya usan ambas aplicaciones y la
// empresa se identifica por RUT. Funciones puras: se prueban sin red ni base.
import { isInternalServiceKeyValid } from "../internalServiceAuth.mjs";
import { validateCompanyStatusChange } from "../companyServiceStatus.mjs";

export const MAX_RUTS = 500;

// Falla cerrado: sin clave configurada (o demasiado corta) nadie pasa.
export function isCrmRequestAuthorized(header, secret) {
  const key = String(secret || "").trim();
  return key.length >= 16 && isInternalServiceKeyValid(header, `Bearer ${key}`);
}

// "76.628.230-K" → { number: "76628230", dv: "K" }; null si no tiene forma de RUT.
export function splitRut(value) {
  const match = /^(\d{6,9})([0-9K])$/.exec(String(value ?? "").replace(/[.\-\s]/g, "").toUpperCase());
  return match ? { number: match[1], dv: match[2] } : null;
}

export const rutKey = (number, dv) => `${number}${String(dv ?? "").toUpperCase()}`;

export function parseRutList(input) {
  const list = Array.isArray(input?.ruts) ? input.ruts : null;
  if (!list?.length || list.length > MAX_RUTS) return { error: `Indica entre 1 y ${MAX_RUTS} RUT.` };
  return { ruts: list.map(splitRut).filter(Boolean) };
}

// Solo lo que el CRM necesita para mostrar y confirmar el cambio.
export function companyForCrm(row) {
  return {
    id: row.id,
    rut: rutKey(row.rut_number, row.rut_dv),
    name: row.business_name,
    status: row.status,
    manageable: row.relationship_type === "client" && ["active", "inactive"].includes(row.status),
  };
}

export function eventForCrm(row) {
  return row ? { status: row.new_status, reasonCode: row.reason_code, reasonDetail: row.reason_detail || "", actorEmail: row.actor_email || "", origin: row.origin, createdAt: row.created_at } : null;
}

export function parseCrmStatusChange(input) {
  const companyId = String(input?.companyId || "").trim();
  const rut = splitRut(input?.rut);
  const actorEmail = String(input?.actorEmail || "").trim().toLowerCase();
  if (!companyId || !rut) return { error: "Falta identificar la empresa." };
  if (actorEmail.length > 200 || !/^[^\s@]+@[^\s@]+$/.test(actorEmail)) return { error: "Falta identificar a la persona que hace el cambio." };
  const change = validateCompanyStatusChange(input);
  return change.error ? change : { ...change, companyId, rut, actorEmail };
}
