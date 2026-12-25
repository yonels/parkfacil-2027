import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { paymentFromChargeSnapshot } from "../pos/cardPaymentAttempts.mjs";
import { buildPosQuoteSnapshot, verifyPosQuoteSnapshot } from "../parkingStayQuoteService.js";
import { loadStoreDiscount, storeDiscountAmount, storeDiscountStayColumns } from "./storeDiscountCharge.mjs";

process.env.POS_QUOTE_HMAC_SECRET ||= "TEST_POS_QUOTE_HMAC_SECRET_FOR_UNIT_TESTS_ONLY_2026";
const SECRET = process.env.POS_QUOTE_HMAC_SECRET;
const STORE_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const now = new Date("2026-12-25T15:00:00Z");
const storeRow = { id: STORE_ID, name: "Café Ñandú", category: "RESTAURANT", discount_percent: 15, expires_on: "2026-12-25", status: "ACTIVE" };

function fakeDb({ store = storeRow, enabled = true, error = null } = {}) {
  const filters = [];
  return { filters, from: (table) => {
    const query = { select: () => query, eq: (...args) => { filters.push([table, ...args]); return query; }, maybeSingle: async () => ({ data: table === "store_discount_stores" ? store : { enabled }, error }) };
    return query;
  } };
}

function signed(storeDiscount) {
  return buildPosQuoteSnapshot({
    stay: { id: "s1", code: "ING-1", parking_id: "p1", updated_at: "2026-12-25T14:00:00Z" },
    quote: { rate: { id: "r1", updatedAt: "2026-12-01T00:00:00Z" }, elapsedMinutes: 90, subtotal: 1990, discount: storeDiscount ? 298 : 0, net: 1422, tax: 270, total: storeDiscount ? 1692 : 1990, storeDiscount },
    calculatedAt: now,
  });
}
const store = { id: STORE_ID, name: "Café Ñandú", category: "RESTAURANT", percent: 15 };

test("el monto se redondea hacia abajo", () => {
  assert.deepEqual([storeDiscountAmount(1990, 15), storeDiscountAmount(1990, 0), storeDiscountAmount(1990, 100)], [298, 0, 1990]);
});

test("carga el locatario con el % de la base y solo de ese estacionamiento", async () => {
  const db = fakeDb();
  assert.deepEqual(await loadStoreDiscount(db, STORE_ID, "p1", now), store);
  assert.ok(db.filters.some((filter) => filter.join() === "store_discount_stores,parking_id,p1"));
  assert.equal(await loadStoreDiscount(db, null, "p1", now), null);
});

test("rechaza módulo apagado, inexistente, inactivo y vencido; un error de la base no pasa por descuento", async () => {
  const cases = [[{ enabled: false }, "DISABLED"], [{ store: null }, "NOT_FOUND"], [{ store: { ...storeRow, status: "INACTIVE" } }, "INACTIVE"], [{ store: { ...storeRow, expires_on: "2026-12-24" } }, "EXPIRED"]];
  for (const [options, code] of cases) await assert.rejects(loadStoreDiscount(fakeDb(options), STORE_ID, "p1", now), { message: `STORE_DISCOUNT_${code}` });
  await assert.rejects(loadStoreDiscount(fakeDb(), "no-uuid", "p1", now), { message: "STORE_DISCOUNT_NOT_FOUND" });
  await assert.rejects(loadStoreDiscount(fakeDb({ error: { code: "42P01" } }), STORE_ID, "p1", now), { code: "42P01" });
});

test("rige hasta el final del día en Chile", async () => {
  assert.ok(await loadStoreDiscount(fakeDb(), STORE_ID, "p1", new Date("2026-12-26T02:59:00Z")));
  await assert.rejects(loadStoreDiscount(fakeDb(), STORE_ID, "p1", new Date("2026-12-26T03:01:00Z")), { message: "STORE_DISCOUNT_EXPIRED" });
});

test("la firma cubre el locatario: cambiarlo, quitarlo o agregarlo la invalida", () => {
  const snapshot = signed(store);
  const valid = (value) => verifyPosQuoteSnapshot(value, value.signature, SECRET);
  assert.equal(valid(snapshot), true);
  assert.equal(valid(Object.fromEntries(Object.entries(snapshot).reverse())), true);
  for (const change of [{ storeDiscountId: "aaaaaaaa-0000-4000-8000-000000000002" }, { storeDiscountName: "Otro" }, { storeDiscountCategory: "STORE" }, { storeDiscountPercent: 50 }, { storeDiscountId: undefined }]) assert.equal(valid({ ...snapshot, ...change }), false);
  const plain = signed(null);
  assert.equal(valid(plain), true);
  assert.equal(valid({ ...plain, storeDiscountId: STORE_ID, storeDiscountName: "X", storeDiscountCategory: "STORE", storeDiscountPercent: 10 }), false);
  assert.ok(!Object.keys(plain).some((key) => key.startsWith("storeDiscount")));
});

test("efectivo y tarjeta guardan las mismas columnas; sin locatario no agregan ninguna", () => {
  const columns = { store_discount_store_id: STORE_ID, store_discount_name: "Café Ñandú", store_discount_category: "RESTAURANT", store_discount_percent: 15 };
  assert.deepEqual(storeDiscountStayColumns(signed(store)), columns);
  const card = paymentFromChargeSnapshot(signed(store), { paymentCode: "PAG-1" });
  assert.deepEqual(Object.fromEntries(Object.keys(columns).map((key) => [key, card[key]])), columns);
  assert.deepEqual(storeDiscountStayColumns(signed(null)), {});
  assert.equal("store_discount_store_id" in paymentFromChargeSnapshot(signed(null)), false);
});

test("la migración de tarjeta solo agrega las cuatro columnas a la función vigente", async () => {
  const read = (name) => readFile(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8");
  const body = (sql) => sql.slice(sql.indexOf("create or replace function public.register_pos_card_payment")).replace(/\r/g, "").split("\n");
  const previous = body(await read("20261020090000_card_payment_tuu_details.sql"));
  const current = body(await read("20261225190000_store_discounts_stage2_payment.sql"));
  const added = current.filter((line) => /^\s+store_discount_/.test(line));
  assert.equal(added.length, 4);
  assert.deepEqual(current.filter((line) => !added.includes(line)), previous);
});
