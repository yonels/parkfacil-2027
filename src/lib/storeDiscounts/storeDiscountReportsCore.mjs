// Reporte «Descuentos por locatario» (SOL-2026-11-12-001, etapa 4). Funciones puras sobre
// estadías pagadas ya acotadas por empresa, estacionamiento y fecha de salida.
import { toOperationalDateTimeParts } from "../dataEntry.mjs";
import { classifiedPaymentMethod } from "../paymentCardType.mjs";
import { categoryLabel } from "./storeDiscountCore.mjs";

export const STORE_REPORT_VIEWS = Object.freeze([
  { id: "detail", label: "Detalle de descuentos" },
  { id: "store", label: "Resumen por locatario" },
  { id: "operator", label: "Resumen por operador" },
]);

const amount = (value) => Number(value) || 0;

export function toStoreDiscountRow(stay, { parkingName = "", companyName = "" } = {}) {
  const exit = toOperationalDateTimeParts(stay.exit_at);
  return {
    id: stay.id,
    date: exit?.entryDate || "-",
    time: exit?.entryTime || "-",
    ticket: stay.code || "-",
    plate: stay.license_plate || "-",
    parkingName,
    companyName,
    operator: stay.exit_operator_name || "-",
    storeName: stay.store_discount_name,
    storeCategory: categoryLabel(stay.store_discount_category),
    storePercent: Number(stay.store_discount_percent),
    subtotalAmount: amount(stay.subtotal_amount),
    discountAmount: amount(stay.discount_amount),
    amount: amount(stay.total_amount),
    paymentMethod: classifiedPaymentMethod(stay),
  };
}

function percentRange(percents) {
  const min = Math.min(...percents);
  const max = Math.max(...percents);
  return min === max ? `${min} %` : `${min} % a ${max} %`;
}

const byDiscount = (key) => (a, b) => b.discountAmount - a.discountAmount || b.storeExits - a.storeExits || a[key].localeCompare(b[key], "es");

// Nombre y tipo: los del cobro más reciente (las filas llegan ordenadas de nueva a antigua).
export function summarizeByStore(stays, places = new Map()) {
  const groups = new Map();
  for (const stay of stays) {
    if (!stay.store_discount_store_id) continue;
    const place = places.get(stay.parking_id) || {};
    const group = groups.get(stay.store_discount_store_id) || {
      id: null, storeName: stay.store_discount_name, storeCategory: categoryLabel(stay.store_discount_category),
      parkingName: place.parkingName || "", companyName: place.companyName || "",
      storeExits: 0, subtotalAmount: 0, discountAmount: 0, amount: 0, percents: [],
    };
    group.storeExits += 1;
    group.subtotalAmount += amount(stay.subtotal_amount);
    group.discountAmount += amount(stay.discount_amount);
    group.amount += amount(stay.total_amount);
    group.percents.push(Number(stay.store_discount_percent));
    groups.set(stay.store_discount_store_id, group);
  }
  return [...groups.values()].map(({ percents, ...group }) => ({ ...group, percentApplied: percentRange(percents) })).sort(byDiscount("storeName"));
}

// Recibe TODAS las salidas pagadas: compara a cada operador con el total de sus cobros, y
// muestra también a los que no aplicaron descuentos. Un pago web no tiene operador.
export function summarizeByOperator(stays, places = new Map()) {
  const groups = new Map();
  for (const stay of stays) {
    if (!stay.exit_operator_id) continue;
    const place = places.get(stay.parking_id) || {};
    const key = `${stay.exit_operator_id}|${stay.parking_id}`;
    const group = groups.get(key) || {
      id: null, operator: stay.exit_operator_name || "-", parkingName: place.parkingName || "", companyName: place.companyName || "",
      paidExits: 0, storeExits: 0, subtotalAmount: 0, discountAmount: 0, stores: new Map(),
    };
    group.paidExits += 1;
    if (stay.store_discount_store_id) {
      group.storeExits += 1;
      group.subtotalAmount += amount(stay.subtotal_amount);
      group.discountAmount += amount(stay.discount_amount);
      const store = group.stores.get(stay.store_discount_store_id) || { name: stay.store_discount_name, count: 0 };
      store.count += 1;
      group.stores.set(stay.store_discount_store_id, store);
    }
    groups.set(key, group);
  }
  return [...groups.values()].map(({ stores, ...group }) => {
    const top = [...stores.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "es"))[0];
    return { ...group, storeRate: Math.round((group.storeExits / group.paidExits) * 1000) / 10, topStore: top ? `${top.name} (${top.count})` : "-" };
  }).sort(byDiscount("operator"));
}
