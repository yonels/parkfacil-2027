import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isZeroTotalCouponCharge } from "./posCoupon.mjs";
import { filterPosStores, receiptRateWithStoreDiscount, receiptStoreDiscount, storeDiscountViewFromQuote } from "./posStoreDiscount.mjs";

const snapshot = { storeDiscountId: "s1", storeDiscountName: "Café Ñandú", storeDiscountPercent: 15, subtotalAmount: 1995, discountAmount: 299, totalAmount: 1696 };

test("la vista sale del cálculo firmado y no existe sin locatario", () => {
  assert.deepEqual(storeDiscountViewFromQuote({ snapshot }), { storeId: "s1", name: "Café Ñandú", percent: 15, subtotal: 1995, discount: 299 });
  assert.equal(storeDiscountViewFromQuote({ snapshot: { totalAmount: 1995 } }), null);
  assert.equal(storeDiscountViewFromQuote(null), null);
});

test("busca sin tildes ni mayúsculas y filtra por tipo", () => {
  const stores = [{ name: "Café Ñandú", category: "RESTAURANT" }, { name: "Óptica", category: "STORE" }];
  assert.deepEqual(filterPosStores(stores, { text: "cafe" }).map((s) => s.name), ["Café Ñandú"]);
  assert.deepEqual(filterPosStores(stores, { category: "STORE" }).map((s) => s.name), ["Óptica"]);
  assert.equal(filterPosStores(null).length, 0);
});

test("comprobante: el descuento va en la línea Tarifa, cabe en 60 y conserva % y monto", () => {
  const view = storeDiscountViewFromQuote({ snapshot });
  assert.equal(receiptRateWithStoreDiscount("Azul", "Azul · $20 por minuto efectivo", view), "Azul · $20 por minuto efectivo · Desc. Café Ñandú 15% -$299");
  for (const name of ["Café", "Restaurante Los Tres Hermanos de la Costa Azul", "X".repeat(80)]) {
    const text = receiptRateWithStoreDiscount("Tarifa general 2026", "Tarifa general 2026 · $20 por minuto efectivo", { ...view, name, percent: 100, discount: 1234567 });
    assert.ok(text.length <= 60, text);
    assert.ok(text.endsWith("100% -$1.234.567"), text);
  }
  assert.equal(receiptRateWithStoreDiscount("Azul", "Azul · $20", null), "Azul · $20");
  assert.equal(receiptRateWithStoreDiscount("Azul", "Azul · $20", { ...view, percent: 0, discount: 0 }), "Azul · $20");
});

test("comprobante con APK 0.5.13+: datos por separado y la tarifa sin el descuento", () => {
  const view = storeDiscountViewFromQuote({ snapshot });
  assert.deepEqual(receiptStoreDiscount("Azul", view), { name: "Café Ñandú", percent: 15, subtotalAmount: 1995, discountAmount: 299, rateDescription: "Azul" });
  assert.equal(receiptStoreDiscount("Azul", { ...view, percent: 0, discount: 0 }), null);
  assert.equal(receiptStoreDiscount("Azul", null), null);
  const source = readFileSync(new URL("../../components/pos/PosTerminal.js", import.meta.url), "utf8");
  // La tarifa limpia se toma antes de agregarle el descuento.
  assert.ok(source.indexOf("payload.storeDiscount = receiptStoreDiscount") < source.indexOf("payload.rateDescription = receiptRateWithStoreDiscount"));
  assert.match(source, /storeDiscounts: closure\.storeDiscounts \|\| null/);
});

test("total $0 por el locatario: salida sin cargo, nunca tarjeta", () => {
  assert.equal(isZeroTotalCouponCharge({ snapshot: { storeDiscountId: "s1", totalAmount: 0 } }), true);
  assert.equal(isZeroTotalCouponCharge({ snapshot: { totalAmount: 0 } }), false);
});

test("el POS envía solo el id del locatario y comparte el candado de PAGAR con el cupón", () => {
  const source = readFileSync(new URL("../../components/pos/PosTerminal.js", import.meta.url), "utf8");
  assert.match(source, /body: JSON\.stringify\(\{ storeId \}\)/);
  assert.match(source, /function changeStoreDiscount\(store\) \{\s+setStorePickerOpen\(false\);\s+void runCouponRequest/);
  assert.match(source, /\{storePickerOpen && selectedVehicle \? \(\s+<PosStorePicker/);
  assert.match(source, /startsWith\("STORE_DISCOUNT_"\)/);
  assert.match(source, /detailStoreVisible = storeDiscountsEnabled && hasPayableQuote && !quote\?\.released/);
});

test("comprobante: con descuento se conserva el valor por minuto y el punto de miles (AAAA-99, 2026-12-25)", () => {
  const view = { name: "Restaurante", percent: 50, subtotal: 6510, discount: 3255 };
  assert.equal(receiptRateWithStoreDiscount("Diurno", "Diurno · $30 por minuto efectivo", view, "$30"), "Diurno · $30/min · Desc. Restaurante 50% -$3.255");
  for (const name of ["Restaurante Los Tres Hermanos de la Costa Azul", "X".repeat(80)]) {
    for (const prices of ["$30", "$35, $25 y $20", "$1.035, $1.025 y $1.020"]) {
      const text = receiptRateWithStoreDiscount("Tarifa general 2026", `Tarifa general 2026 · ${prices} por minuto efectivo`, { ...view, name }, prices);
      assert.ok(text.length <= 60, text);
      assert.ok(text.startsWith(`${prices}/min`), text);
      assert.ok(text.endsWith("50% -$3.255"), text);
    }
  }
});
