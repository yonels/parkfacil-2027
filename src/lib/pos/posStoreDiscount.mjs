// Locatario en el POS (SOL-2026-11-12-001): lo que se muestra al cobrar y se imprime en
// el comprobante. Todo sale del cálculo firmado; el POS no calcula descuentos.
import { searchKey } from "../storeDiscounts/storeDiscountCore.mjs";
import { RECEIPT_RATE_MAX_LENGTH, receiptClp } from "./paymentReceiptCore.mjs";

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
// tarifa y luego el nombre; el precio por minuto, el % y el monto van completos.
export function receiptRateWithStoreDiscount(rateName, rateDescription, view, minutePrices = "") {
  if (!view || !(view.discount > 0)) return rateDescription;
  const amount = `${view.percent}% -${receiptClp(view.discount)}`;
  const discount = `Desc. ${view.name} ${amount}`;
  const name = String(rateName || "").trim();
  const price = minutePrices ? `${minutePrices}/min` : "";
  const rates = price ? [rateDescription, [name, price].filter(Boolean).join(" · "), price] : [rateDescription, name];
  const candidates = rates.filter(Boolean).map((rate) => `${rate} · ${discount}`).concat(price ? [] : discount);
  const fits = candidates.find((candidate) => candidate.length <= RECEIPT_RATE_MAX_LENGTH);
  if (fits) return fits;
  const prefix = price ? `${price} · ` : "";
  const room = RECEIPT_RATE_MAX_LENGTH - `${prefix}Desc.  ${amount}`.length;
  if (room < 2) return [`${prefix}Desc. ${amount}`, `Desc. ${amount}`].find((text) => text.length <= RECEIPT_RATE_MAX_LENGTH);
  return `${prefix}Desc. ${view.name.slice(0, room - 1).trim()}… ${amount}`;
}
