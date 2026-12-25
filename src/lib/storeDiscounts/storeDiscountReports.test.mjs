import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { summarizeByOperator, summarizeByStore, toStoreDiscountRow } from "./storeDiscountReportsCore.mjs";
import { storeDiscountsByStay, storeDiscountTotalsByShift, storeDiscountTotalsForShift } from "./storeDiscountTotals.mjs";

const stay = (over = {}) => ({
  id: "1", code: "ING-1", license_plate: "AABB11", parking_id: "p1", exit_at: "2026-12-26T02:30:00.000Z", exit_operator_id: "o1", exit_operator_name: "Ana",
  payment_method: "CASH", subtotal_amount: 1995, discount_amount: 299, total_amount: 1696,
  store_discount_store_id: "s1", store_discount_name: "Café", store_discount_category: "RESTAURANT", store_discount_percent: 15, ...over,
});
const none = { store_discount_store_id: null, store_discount_name: null, store_discount_category: null, store_discount_percent: null, discount_amount: 0, total_amount: 1995 };
const places = new Map([["p1", { parkingName: "Mall", companyName: "Empresa" }]]);

test("detalle: fecha y hora de Chile, y los datos guardados al cobrar", () => {
  const row = toStoreDiscountRow(stay(), places.get("p1"));
  assert.deepEqual([row.date, row.time, row.storeName, row.storeCategory, row.storePercent, row.discountAmount, row.amount, row.parkingName], ["25-12-2026", "23:30", "Café", "Restaurante", 15, 299, 1696, "Mall"]);
});

test("por locatario: agrupa por su id aunque cambie de nombre o %, y ordena por descuento", () => {
  const rows = summarizeByStore([
    stay({ store_discount_name: "Café Nuevo", store_discount_percent: 20, discount_amount: 399, total_amount: 1596 }), stay(), stay(none),
    stay({ store_discount_store_id: "s2", store_discount_name: "Óptica", store_discount_category: "STORE", store_discount_percent: 0, discount_amount: 0, total_amount: 1995 }),
  ], places);
  assert.deepEqual(rows.map((row) => [row.storeName, row.percentApplied, row.storeExits, row.discountAmount]), [["Café Nuevo", "15 % a 20 %", 2, 698], ["Óptica", "0 %", 1, 0]]);
});

test("por operador: compara con todas sus salidas, incluye a quien no aplicó y omite pagos web", () => {
  const rows = summarizeByOperator([stay(), stay(none), stay(none), stay({ ...none, exit_operator_id: "o2", exit_operator_name: "Luis" }), stay({ ...none, exit_operator_id: null })], places);
  assert.deepEqual(rows.map((row) => [row.operator, row.paidExits, row.storeExits, row.storeRate, row.topStore]), [["Ana", 3, 1, 33.3, "Café (1)"], ["Luis", 1, 0, 0, "-"]]);
});

function fakeDb({ rows = [], error = null }) {
  const query = {};
  for (const method of ["select", "in", "eq", "not", "order"]) query[method] = () => query;
  query.range = (from, to) => Promise.resolve(error ? { data: null, error } : { data: rows.slice(from, to + 1), error: null });
  return { from: () => query };
}

test("turno: suma más de 1.000 descuentos; sin migración da cero y un error no impide el cierre", async () => {
  const rows = Array.from({ length: 1201 }, (_, index) => ({ id: String(index), payment_shift_id: "t1", discount_amount: 10 }));
  assert.deepEqual((await storeDiscountTotalsByShift(fakeDb({ rows }), ["t1"])).get("t1"), { count: 1201, discountAmount: 12010 });
  assert.deepEqual(await storeDiscountTotalsForShift(fakeDb({ error: { code: "42703" } }), "t1"), { count: 0, discountAmount: 0 });
  assert.equal(await storeDiscountTotalsForShift(fakeDb({ error: { code: "57014" } }), "t1"), null);
  await assert.rejects(storeDiscountTotalsByShift(fakeDb({ error: { code: "57014" } }), ["t1"]));
});

test("recaudación: solo busca locatario en pagos con descuento que no es de cupón", async () => {
  const names = await storeDiscountsByStay(fakeDb({ rows: [{ id: "a", store_discount_name: "Café", store_discount_percent: 15 }] }), [{ id: "a", discount_amount: 5, coupon_id: null }]);
  assert.deepEqual(names.get("a"), { name: "Café", percent: 15 });
  assert.equal((await storeDiscountsByStay({ from() { throw new Error("no debe consultar"); } }, [{ id: "b", discount_amount: 5, coupon_id: "c" }, { id: "d", discount_amount: 0 }])).size, 0);
});

test("la pantalla de reportes tiene la pestaña y ya no llama «cupón» a todo descuento", () => {
  const page = readFileSync(new URL("../../app/reportes-off-street/page.js", import.meta.url), "utf8");
  assert.match(page, /\{ id: "locatarios", label: "Descuentos por locatario" \}/);
  assert.doesNotMatch(page, /Descuento cupón/);
});
