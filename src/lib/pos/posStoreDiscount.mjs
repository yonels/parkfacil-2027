// Locatario en el POS (SOL-2026-11-12-001): lo que se muestra al cobrar y se imprime en
// el comprobante. Todo sale del cálculo firmado; el POS no calcula descuentos.
import { searchKey } from "../storeDiscounts/storeDiscountCore.mjs";
import { RECEIPT_RATE_MAX_LENGTH } from "./paymentReceiptCore.mjs";

const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export function storeDiscountViewFromQuote(quote) {
  const snapshot = quote?.snapshot;
  if (!snapshot?.storeDiscountId) return null;
  return {
    storeId: snapshot.storeDiscountId,
    name: String(snapshot.storeDiscountName || ""),
    percent: number(snapshot.storeDiscountPercent),
    subtotal: number(snapshot.subtotalAmount),
    discount: number(snapshot.discountAmount),
  };
}

export function filterPosStores(stores, { text = "", category = "" } = {}) {
  const term = searchKey(text);
  return (stores || []).filter((store) => (!term || searchKey(store.name).includes(term)) && (!category || store.category === category));
}

// Datos para las líneas propias del comprobante (APK 0.5.13+). Las anteriores los ignoran y
// usan la línea «Tarifa»; por eso aquí viaja la tarifa sin el descuento.
export function receiptStoreDiscount(rateDescription, view) {
  if (!view || !(view.discount > 0)) return null;
  return { name: view.name, percent: view.percent, subtotalAmount: view.subtotal, discountAmount: view.discount, rateDescription: rateDescription || "" };
}

// Línea «Tarifa» con el descuento, para las APK hasta la 0.5.12. Solo tienen línea propia para cupones y
// la rotula «Cupon», así que el locatario se informa aquí. Si no cabe se acorta la
// tarifa y luego el nombre; el % y el monto van siempre completos.
export function receiptRateWithStoreDiscount(rateName, rateDescription, view) {
  if (!view || !(view.discount > 0)) return rateDescription;
  const amount = `${view.percent}% -$${Math.round(view.discount).toLocaleString("es-CL")}`;
  const discount = `Desc. ${view.name} ${amount}`;
  const candidates = [rateDescription, String(rateName || "").trim()].filter(Boolean).map((rate) => `${rate} · ${discount}`).concat(discount);
  const fits = candidates.find((candidate) => candidate.length <= RECEIPT_RATE_MAX_LENGTH);
  if (fits) return fits;
  const room = RECEIPT_RATE_MAX_LENGTH - `Desc.  ${amount}`.length;
  return `Desc. ${view.name.slice(0, room - 1).trim()}… ${amount}`;
}
