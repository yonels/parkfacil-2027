// Creación simplificada de cupones (SOL-2026-12-18-002). Decisiones del usuario:
// - la tienda se registra sola al generar cupones (sin paso «Registrar tienda»);
// - el descuento es solo en pesos o en % del total a cobrar;
// - inicio inmediato, estado Activo y código automático; vigencia por botones.
// Funciones puras: las usan la pantalla y la API, y se prueban sin navegador.

export const QUICK_BENEFIT_TYPES = Object.freeze(["FIXED_AMOUNT", "PERCENTAGE"]);
export const QUICK_AMOUNTS = Object.freeze([500, 1000, 2000, 3000]);
export const QUICK_PERCENTAGES = Object.freeze([10, 20, 30, 50]);
export const QUICK_QUANTITIES = Object.freeze([10, 20, 50, 100]);
export const MAX_BATCH = 100;
export const VALIDITY_PRESETS = Object.freeze([
  { id: "today", label: "Hoy" },
  { id: "d7", label: "7 días" },
  { id: "d30", label: "30 días" },
  { id: "eom", label: "Fin de mes" },
]);
export const DEFAULT_QUICK = Object.freeze({ benefitType: "FIXED_AMOUNT", value: 1000, quantity: 20, validity: "d7" });

const DAY_MS = 24 * 60 * 60 * 1000;
const endOfDay = (date) => { const copy = new Date(date); copy.setHours(23, 59, 0, 0); return copy; };

// Rango de vigencia desde `now` (hora local del navegador): termina a las 23:59.
export function validityRange(preset, now = new Date()) {
  const start = new Date(now);
  let end;
  if (preset === "today") end = endOfDay(start);
  else if (preset === "d30") end = endOfDay(new Date(start.getTime() + 30 * DAY_MS));
  else if (preset === "eom") end = endOfDay(new Date(start.getFullYear(), start.getMonth() + 1, 0));
  else end = endOfDay(new Date(start.getTime() + 7 * DAY_MS));
  return { validFrom: start.toISOString(), expiresAt: end.toISOString() };
}

// Qué botón de vigencia corresponde a un lote anterior (para «Repetir último»).
export function inferValidityPreset(validFrom, expiresAt) {
  const start = new Date(validFrom); const end = new Date(expiresAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return DEFAULT_QUICK.validity;
  const sameDay = start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth() && start.getDate() === end.getDate();
  if (sameDay) return "today";
  const lastOfMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  if (end.getMonth() === start.getMonth() && end.getDate() === lastOfMonth) return "eom";
  const days = Math.round((end - start) / DAY_MS);
  return days >= 20 ? "d30" : "d7";
}

export function normalizeStoreName(name) {
  return String(name ?? "").trim().replace(/\s+/g, " ");
}

export function findMerchantByName(merchants, name, companyId = null) {
  const key = normalizeStoreName(name).toLocaleLowerCase("es-CL");
  if (!key) return null;
  return (merchants || []).find((merchant) => normalizeStoreName(merchant.name).toLocaleLowerCase("es-CL") === key && (!companyId || merchant.companyId === companyId)) || null;
}

// Código interno automático: TDA-001, TDA-002… siguiente al mayor usado.
export function nextMerchantCode(existingCodes = []) {
  let max = 0;
  for (const code of existingCodes) {
    const match = /^TDA-(\d+)$/i.exec(String(code || "").trim());
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `TDA-${String(max + 1).padStart(3, "0")}`;
}

export function defaultCampaignName(storeName, now = new Date()) {
  const date = `${String(now.getDate()).padStart(2, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${now.getFullYear()}`;
  const store = normalizeStoreName(storeName);
  return store ? `${store} · ${date}` : `Cupones · ${date}`;
}

// null si es válido; si no, el mensaje para la pantalla o la API.
export function quickBenefitError(benefitType, value) {
  const amount = Number(value);
  if (!QUICK_BENEFIT_TYPES.includes(benefitType)) return "El descuento debe ser en pesos o en % del total a cobrar.";
  if (!Number.isFinite(amount) || amount <= 0) return benefitType === "PERCENTAGE" ? "Indica un porcentaje entre 1 y 100." : "Indica un monto en pesos mayor que 0.";
  if (benefitType === "PERCENTAGE" && (amount < 1 || amount > 100)) return "Indica un porcentaje entre 1 y 100.";
  if (benefitType === "FIXED_AMOUNT" && !Number.isInteger(amount)) return "El monto en pesos debe ser un número entero.";
  return null;
}

export function quickBenefitText(benefitType, value) {
  const amount = Number(value);
  if (benefitType === "PERCENTAGE") return `${amount} % del total`;
  return `$${Math.round(amount).toLocaleString("es-CL")} de descuento`;
}

// Último lote de una tienda: cupones con la misma campaña y vigencia (el listado
// llega del más nuevo al más antiguo). Solo lotes en pesos o %; null si no hay.
export function lastBatchForMerchant(coupons, merchantId) {
  const list = (coupons || []).filter((coupon) => (coupon.redeemingMerchantId || coupon.merchantId) === merchantId);
  const latest = list.find((coupon) => QUICK_BENEFIT_TYPES.includes(coupon.benefitType));
  if (!latest) return null;
  const quantity = list.filter((coupon) => coupon.name === latest.name && coupon.validFrom === latest.validFrom && coupon.expiresAt === latest.expiresAt).length;
  return { benefitType: latest.benefitType, value: Number(latest.value), quantity: Math.max(1, Math.min(MAX_BATCH, quantity)), validity: inferValidityPreset(latest.validFrom, latest.expiresAt) };
}

// Cupones aún utilizables del último lote de la tienda, para imprimir o enviar de nuevo.
export function lastBatchCoupons(coupons, merchantId) {
  const list = (coupons || []).filter((coupon) => (coupon.redeemingMerchantId || coupon.merchantId) === merchantId);
  const latest = list.find((coupon) => QUICK_BENEFIT_TYPES.includes(coupon.benefitType));
  if (!latest) return [];
  return list.filter((coupon) => coupon.name === latest.name && coupon.validFrom === latest.validFrom && coupon.expiresAt === latest.expiresAt && coupon.status === "ACTIVE");
}

export function clampQuantity(value) {
  return Math.max(1, Math.min(MAX_BATCH, Math.floor(Number(value) || 1)));
}
