// «Configurar cupones» (SOL-2026-12-18-002): árbol Empresa → Tiendas con los 6 pasos
// para dejar una empresa usando cupones, al estilo de «Configurar empresa». Funciones
// puras: la API arma el estado con datos reales y la pantalla solo lo muestra.
import { COUPON_MODULE_STATUS, resolveCouponModuleStatus } from "./couponModuleCore.mjs";
import { lastBatchForMerchant } from "./couponQuickCreate.mjs";

export const COUPON_SETUP_STEPS = [
  { n: 1, key: "empresa", question: "¿Puede usar cupones?", name: "Empresa Off Street", rootOnly: true },
  { n: 2, key: "crm", question: "¿Qué se vendió?", name: "Propuesta CRM", rootOnly: true, optional: true },
  { n: 3, key: "contratacion", question: "¿Está contratado?", name: "Contratación", rootOnly: true },
  { n: 4, key: "activo", question: "¿Está encendido?", name: "Módulo activo", rootOnly: true },
  { n: 5, key: "tiendas", question: "¿A quién le doy cupones?", name: "Tiendas" },
  { n: 6, key: "cupones", question: "¿Ya los entregué?", name: "Cupones" },
];

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const dateText = (value) => {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString("es-CL", { timeZone: "America/Santiago" }) : "";
};

// Cupón de la API (/api/cupones) o fila de la base → forma común.
export function couponForSetup(row) {
  return {
    merchantId: row.merchantId ?? row.merchant_id ?? null,
    redeemingMerchantId: row.redeemingMerchantId ?? row.redeeming_merchant_id ?? null,
    status: row.status,
    name: row.name,
    benefitType: row.benefitType ?? row.benefit_type,
    value: row.value ?? row.benefitValue ?? row.benefit_value,
    validFrom: row.validFrom ?? row.valid_from,
    expiresAt: row.expiresAt ?? row.expires_at,
    deliveredAt: row.deliveredAt ?? row.delivered_at ?? null,
    createdAt: row.createdAt ?? row.created_at ?? null,
  };
}

// Tiendas de la empresa con emitidos, usados, entregados y último lote (en pesos o %).
export function storesForSetup(merchants, coupons) {
  const sorted = [...coupons].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return merchants
    .filter((merchant) => merchant.status !== "INACTIVE")
    .map((merchant) => {
      const own = sorted.filter((coupon) => (coupon.redeemingMerchantId || coupon.merchantId) === merchant.id);
      return {
        id: merchant.id,
        name: merchant.name,
        email: merchant.contact_email || merchant.contactEmail || "",
        issued: own.length,
        redeemed: own.filter((coupon) => coupon.status === "REDEEMED").length,
        delivered: own.filter((coupon) => coupon.deliveredAt).length,
        last: lastBatchForMerchant(sorted, merchant.id),
        lastAt: own.find((coupon) => coupon.createdAt)?.createdAt || null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

// Estado de cada paso: ok | warn (falta) | lock (bloqueado por el anterior) | optional.
export function buildCouponSetup({ company, module = null, contract = null, merchants = [], coupons = [], now = Date.now() }) {
  const offStreet = Array.isArray(company?.enabled_products) ? company.enabled_products.includes("OFF_STREET") : company?.offStreet === true;
  const status = resolveCouponModuleStatus({ module, contract, now });
  const stores = storesForSetup(merchants, coupons.map(couponForSetup));
  const issued = stores.reduce((sum, store) => sum + store.issued, 0);
  const delivered = stores.reduce((sum, store) => sum + store.delivered, 0);
  const redeemed = stores.reduce((sum, store) => sum + store.redeemed, 0);
  const contractOk = Boolean(contract) && status !== COUPON_MODULE_STATUS.EXPIRED;
  const activeOk = status === COUPON_MODULE_STATUS.ACTIVE;

  const facts = {
    empresa: { ok: offStreet, detail: offStreet ? "Off Street habilitado." : "La empresa no tiene Off Street: los cupones son de Off Street." },
    crm: { ok: Boolean(contract?.crmProposalNumber), detail: contract?.crmProposalNumber ? `Propuesta ${contract.crmProposalNumber} asociada a la contratación.` : "Sin propuesta del CRM asociada (opcional)." },
    contratacion: {
      ok: contractOk,
      detail: !contract ? "Falta registrar la contratación del módulo." : status === COUPON_MODULE_STATUS.EXPIRED ? `La contratación ${contract.contractReference || ""} venció el ${dateText(contract.endsAt)}: registra una nueva versión.` : `${contract.contractReference || "Sin referencia"} · ${contract.termMonths || "—"} meses · ${dateText(contract.startsAt)} a ${dateText(contract.endsAt)}`,
    },
    activo: {
      ok: activeOk,
      detail: activeOk ? "Activo: la empresa puede generar y canjear cupones." : status === COUPON_MODULE_STATUS.NOT_STARTED ? `Activado; la contratación comienza el ${dateText(contract?.startsAt)}.` : status === COUPON_MODULE_STATUS.DISABLED ? "Contratado, pero el módulo está desactivado." : "Falta activar el módulo.",
    },
    tiendas: { ok: stores.length > 0, detail: stores.length ? `${plural(stores.length, "tienda", "tiendas")}: ${stores.map((store) => store.name).join(", ")}` : "Sin tiendas: se registran solas al generar cupones." },
    cupones: { ok: delivered > 0, detail: issued ? `${plural(issued, "emitido", "emitidos")} · ${plural(delivered, "entregado", "entregados")} · ${plural(redeemed, "usado", "usados")} en POS` : "Aún no hay cupones generados." },
  };
  const requires = { contratacion: "empresa", activo: "contratacion", tiendas: "activo", cupones: "tiendas" };
  const steps = COUPON_SETUP_STEPS.map((step) => {
    const fact = facts[step.key];
    const blocked = requires[step.key] && !facts[requires[step.key]].ok;
    const state = fact.ok ? "ok" : step.optional ? "optional" : blocked ? "lock" : "warn";
    return { ...step, state, detail: fact.detail };
  });
  return {
    id: company.id,
    name: company.trade_name || company.business_name || company.name || company.id,
    businessName: company.business_name || "",
    rut: setupRut(company),
    offStreet,
    status,
    contract: contract ? { id: contract.id, version: contract.version, reference: contract.contractReference || "", crmProposalNumber: contract.crmProposalNumber || "", monthlyFeeUf: contract.monthlyFeeUf, startsAt: contract.startsAt, endsAt: contract.endsAt } : null,
    stores,
    totals: { issued, delivered, redeemed },
    steps,
  };
}

// RUT de la empresa con puntos y guion (77.884.232-0); vacío si no viene.
export function setupRut(company) {
  const number = String(company?.rut_number ?? "").replace(/\D/g, "");
  const dv = String(company?.rut_dv ?? "").trim().toUpperCase();
  if (!number) return "";
  return `${number.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}${dv ? `-${dv}` : ""}`;
}

// Texto comparable: minúsculas y sin tildes («Clínica» = «clinica»).
const fold = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Buscador de «Configurar cupones» (SOL-2026-12-18-002): nombre de fantasía, razón social,
// RUT (con o sin puntos y guion) y nombre de tienda; sin distinguir mayúsculas ni tildes.
export function couponSetupMatches(company, query) {
  const text = fold(query).trim();
  if (!text) return true;
  const fields = [company?.name, company?.businessName, company?.rut, ...(company?.stores || []).map((store) => store?.name)];
  if (fields.some((field) => fold(field).includes(text))) return true;
  const digits = text.replace(/[^0-9k]/g, "");
  if (digits.length < 3 || /[a-jl-z]/.test(text.replace(/[^a-z]/g, ""))) return false;
  return fold(company?.rut).replace(/[^0-9k]/g, "").includes(digits);
}

// El administrador del cliente ve solo los pasos 5 y 6 (el resto es de Root).
export function stepsForRole(steps, isRoot) {
  return isRoot ? steps : steps.filter((step) => !step.rootOnly);
}

export function setupProgress(steps) {
  const required = steps.filter((step) => !step.optional);
  return { done: required.filter((step) => step.state === "ok").length, total: required.length };
}

// «Contratar y activar»: el inicio es hoy en Santiago (AAAA-MM-DD).
export function santiagoToday(now = Date.now()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
}

export const QUICK_CONTRACT_REASON = "Alta desde Configurar cupones";
