import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { canAccessPath } from "../auth/permissions.mjs";
import { chileToday, filterStores, isIsoDate, parsePercent, storeCounts, storeStatus, validateStoreInput } from "./storeDiscountCore.mjs";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const store = (name, extra = {}) => ({ id: name, parkingId: "p1", name, category: "STORE", discountPercent: 10, active: true, expiresOn: "2027-01-31", ...extra });

test("el % acepta solo enteros de 0 a 100", () => {
  for (const [value, expected] of [["0", 0], [0, 0], ["15", 15], [" 100 ", 100], [100, 100]]) assert.equal(parsePercent(value), expected);
  for (const value of ["", null, undefined, "101", "-5", "12,5", "12.5", 12.5, -1, "1e1", "abc", true]) {
    assert.equal(parsePercent(value), null, String(value));
  }
});

const today = "2026-12-25";

test("valida nombre, tipo y %; limpia espacios", () => {
  assert.deepEqual(validateStoreInput({ name: "  Café   del Patio ", category: "RESTAURANT", discountPercent: "20", expiresOn: today }, { today }), { ok: true, errors: {}, row: { name: "Café del Patio", category: "RESTAURANT", discountPercent: 20, expiresOn: today } });
  assert.deepEqual(Object.keys(validateStoreInput(null).errors), ["name", "category", "discountPercent", "expiresOn"]);
  assert.ok(validateStoreInput({ name: "x".repeat(61), category: "STORE", discountPercent: 1 }).errors.name);
});

test("busca sin tildes, filtra por estacionamiento, tipo y estado, y ordena", () => {
  const stores = [store("Zapatería"), store("Óptica Buena Vista"), store("Café", { category: "RESTAURANT", active: false }), store("Óptica Norte", { parkingId: "p2" }), store("Bazar", { expiresOn: "2026-12-24" })];
  const names = (filters) => filterStores(stores, { parkingId: "p1", today, ...filters }).map((item) => item.name);
  assert.deepEqual(names(), ["Bazar", "Café", "Óptica Buena Vista", "Zapatería"]);
  assert.deepEqual(names({ text: "OPTICA" }), ["Óptica Buena Vista"]);
  assert.deepEqual(names({ category: "RESTAURANT" }), ["Café"]);
  assert.deepEqual(names({ status: "inactive" }), ["Café"]);
  assert.deepEqual(names({ status: "expired" }), ["Bazar"]);
  assert.deepEqual(storeCounts(stores, "p1", today), { current: 2, expired: 1, inactive: 1, total: 4 });
});

test("expiración: obligatoria, no anterior a hoy y vigente hasta el final del día en Chile", () => {
  const errorFor = (expiresOn, extra) => validateStoreInput({ name: "Café", category: "STORE", discountPercent: 1, expiresOn }, { today, ...extra }).errors.expiresOn;
  for (const value of ["", undefined, "2026-02-30", "31-12-2026", "2026-12-24"]) assert.ok(errorFor(value), String(value));
  assert.equal(errorFor(today), undefined);
  assert.equal(errorFor("2026-12-24", { previousExpiresOn: "2026-12-24" }), undefined);
  assert.equal(isIsoDate("2028-02-29"), true);
  assert.deepEqual([storeStatus(store("A", { expiresOn: today }), today), storeStatus(store("A", { expiresOn: "2026-12-24" }), today), storeStatus(store("A", { active: false }), today)], ["current", "expired", "inactive"]);
  // 02:30 UTC del 26 sigue siendo 25 en Chile (UTC-3 en verano).
  assert.equal(chileToday(new Date("2026-12-26T02:30:00Z")), "2026-12-25");
});

test("acceso: administrador con Off Street y Root; nunca el operador", () => {
  const path = "/descuentos-locatario";
  const client = { portal: "client", enabledProducts: ["OFF_STREET"] };
  assert.equal(canAccessPath({ ...client, role: "company_admin" }, path), true);
  assert.equal(canAccessPath({ portal: "root", role: "platform_admin" }, path), true);
  assert.equal(canAccessPath({ ...client, role: "operator" }, path), false);
  assert.equal(canAccessPath({ portal: "terminal", role: "operator" }, path), false);
  assert.equal(canAccessPath({ ...client, role: "company_admin", enabledProducts: ["ON_STREET"] }, path), false);
});

test("las rutas exigen administrador para escribir locatarios y pasan por las funciones SQL", async () => {
  const list = await read("../../app/api/descuentos-locatario/route.js");
  const item = await read("../../app/api/descuentos-locatario/[id]/route.js");
  assert.match(list.slice(list.indexOf("function POST")), /authorizeStoreDiscounts\(request, "admin"\)/);
  assert.match(item, /authorizeStoreDiscounts\(request, "admin"\)/);
  for (const source of [list, item]) assert.doesNotMatch(source, /\.(insert|update|upsert|delete)\(/);
});

test("la migración no toca el cobro y deja la escritura solo en las funciones", async () => {
  const sql = await read("../../../supabase/migrations/20261225160000_store_discounts_stage1.sql");
  assert.doesNotMatch(sql, /alter table public\.(parking_stays|coupons|coupon_merchants)/);
  assert.match(sql, /check \(discount_percent between 0 and 100\)/);
  assert.match(sql, /grant select on public\.store_discount_parking_settings, public\.store_discount_stores, public\.store_discount_events to service_role;/);
  assert.doesNotMatch(sql, /grant (insert|update|delete|all)/);
});
