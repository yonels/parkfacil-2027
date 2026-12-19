import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildCouponSetup, couponSetupMatches, santiagoToday, setupProgress, stepsForRole } from "./couponSetupCore.mjs";

const NOW = Date.parse("2026-12-18T15:00:00Z");
const company = { id: "emp-1", trade_name: "Baech", enabled_products: ["OFF_STREET"] };
const contract = { id: "c1", version: 2, contractReference: "CUP-2026-0001", crmProposalNumber: "PF-1", termMonths: 12, startsAt: "2026-12-18T03:00:00Z", endsAt: "2027-12-18T03:00:00Z", monthlyFeeUf: 2.5 };
const states = (setup) => Object.fromEntries(setup.steps.map((step) => [step.key, step.state]));

test("empresa nueva: contratación falta y lo que sigue queda bloqueado", () => {
  const setup = buildCouponSetup({ company, now: NOW });
  assert.deepEqual(states(setup), { empresa: "ok", crm: "optional", contratacion: "warn", activo: "lock", tiendas: "lock", cupones: "lock" });
  assert.deepEqual(setupProgress(setup.steps), { done: 1, total: 5 });
});

test("sin Off Street: el paso 1 falta y la contratación queda bloqueada", () => {
  const setup = buildCouponSetup({ company: { ...company, enabled_products: ["ON_STREET"] }, now: NOW });
  assert.equal(states(setup).empresa, "warn");
  assert.equal(states(setup).contratacion, "lock");
});

test("contratado sin activar: falta activar; desactivado lo dice", () => {
  const setup = buildCouponSetup({ company, contract, module: { enabled: false }, now: NOW });
  assert.equal(states(setup).contratacion, "ok");
  assert.equal(states(setup).activo, "warn");
  assert.match(setup.steps[3].detail, /desactivado/);
  assert.equal(states(setup).tiendas, "lock");
});

test("activo con tienda y cupones entregados: todo completo, con conteos y último lote", () => {
  const merchants = [{ id: "m1", name: "Demo 3", contact_email: "info@parkfacil.cl", status: "ACTIVE" }, { id: "m2", name: "Vieja", status: "INACTIVE" }];
  const coupon = { merchant_id: "m1", status: "ACTIVE", name: "Demo 3 · 18-12-2026", benefit_type: "FIXED_AMOUNT", benefit_value: 500, valid_from: "2026-12-18T15:00:00Z", expires_at: "2026-12-19T02:59:00Z", delivered_at: "2026-12-18T15:01:00Z", created_at: "2026-12-18T15:00:00Z" };
  const coupons = [coupon, { ...coupon, status: "REDEEMED" }, { ...coupon, delivered_at: null }];
  const setup = buildCouponSetup({ company, contract, module: { enabled: true }, merchants, coupons, now: NOW });
  assert.deepEqual(states(setup), { empresa: "ok", crm: "ok", contratacion: "ok", activo: "ok", tiendas: "ok", cupones: "ok" });
  assert.equal(setup.stores.length, 1, "la tienda inactiva no se muestra");
  assert.deepEqual({ issued: setup.stores[0].issued, delivered: setup.stores[0].delivered, redeemed: setup.stores[0].redeemed }, { issued: 3, delivered: 2, redeemed: 1 });
  assert.equal(setup.stores[0].last.quantity, 3);
  assert.equal(setup.stores[0].lastAt, "2026-12-18T15:00:00Z");
  assert.equal(setup.stores[0].last.benefitType, "FIXED_AMOUNT");
  assert.match(setup.steps[5].detail, /3 emitidos · 2 entregados · 1 usado en POS/);
});

test("contratación vencida o futura", () => {
  const expired = buildCouponSetup({ company, contract: { ...contract, endsAt: "2026-12-01T03:00:00Z" }, module: { enabled: true }, now: NOW });
  assert.equal(states(expired).contratacion, "warn");
  assert.match(expired.steps[2].detail, /venció/);
  const future = buildCouponSetup({ company, contract: { ...contract, startsAt: "2026-12-20T03:00:00Z" }, module: { enabled: true }, now: NOW });
  assert.equal(states(future).activo, "warn");
  assert.match(future.steps[3].detail, /comienza el/);
});

test("administrador del cliente: solo pasos 5 y 6", () => {
  const setup = buildCouponSetup({ company, now: NOW });
  assert.deepEqual(stepsForRole(setup.steps, false).map((step) => step.n), [5, 6]);
  assert.equal(stepsForRole(setup.steps, true).length, 6);
});

test("inicio hoy en Santiago", () => {
  assert.equal(santiagoToday(Date.parse("2026-12-19T02:30:00Z")), "2026-12-18");
  assert.equal(santiagoToday(Date.parse("2026-12-19T03:30:00Z")), "2026-12-19");
});

test("rutas: contratar y activar es solo Root, exige propuesta del CRM si se indica, y el menú tiene la opción", () => {
  const route = readFileSync(new URL("../../app/api/cupones/configurar/[companyId]/route.js", import.meta.url), "utf8");
  assert.match(route, /authorizeCouponModuleRoot\(request\)/);
  assert.match(route, /CRM_PROPOSAL_NOT_FOUND/);
  assert.match(route, /coupon_module_save_contract[\s\S]*coupon_module_set_state/);
  assert.match(route, /termMonths: 12, startsAt: santiagoToday\(\)/);
  const list = readFileSync(new URL("../../app/api/cupones/configurar/route.js", import.meta.url), "utf8");
  assert.match(list, /stepsForRole\(setup\.steps, isRoot\)/);
  const nav = readFileSync(new URL("../../config/navigation.js", import.meta.url), "utf8");
  assert.match(nav, /\{ href: "\/cupones\/configurar", label: "Configurar cupones" \}/);
  const client = readFileSync(new URL("../../components/cupones/CouponsClient.js", import.meta.url), "utf8");
  assert.match(client, /params\.get\("generar"\) !== "1"/);
});

test("buscador: razón social, RUT, tildes y tiendas (SOL-2026-12-18-002)", () => {
  const baech = buildCouponSetup({ company: { ...company, business_name: "RESTAURANTE SOCIEDAD BEACH LIMITADA", rut_number: "77884232", rut_dv: "k" }, merchants: [{ id: "m1", name: "Demo 3" }], now: NOW });
  assert.equal(baech.businessName, "RESTAURANTE SOCIEDAD BEACH LIMITADA");
  assert.equal(baech.rut, "77.884.232-K");
  assert.equal(couponSetupMatches(baech, ""), true);
  assert.equal(couponSetupMatches(baech, "restaurante"), true);
  assert.equal(couponSetupMatches(baech, "Baech"), true);
  assert.equal(couponSetupMatches(baech, "demo 3"), true);
  assert.equal(couponSetupMatches(baech, "77.884.232-K"), true);
  assert.equal(couponSetupMatches(baech, "77884232k"), true);
  assert.equal(couponSetupMatches(baech, "884232"), true);
  assert.equal(couponSetupMatches(baech, "clinica"), false);
  assert.equal(couponSetupMatches(baech, "12345"), false);
  const ramis = buildCouponSetup({ company: { id: "emp-2", trade_name: "Clínica Ramis", enabled_products: ["OFF_STREET"] }, now: NOW });
  assert.equal(couponSetupMatches(ramis, "clinica"), true);
  assert.equal(couponSetupMatches(ramis, "CLÍNICA"), true);
  assert.equal(ramis.rut, "");
});

test("pantalla y API usan el buscador nuevo", () => {
  const client = readFileSync(new URL("../../components/cupones/CouponSetupClient.js", import.meta.url), "utf8");
  assert.match(client, /couponSetupMatches\(company, filter\)/);
  const route = readFileSync(new URL("../../app/api/cupones/configurar/route.js", import.meta.url), "utf8");
  assert.match(route, /rut_number,rut_dv/);
});

test("activar módulo: botones al siguiente paso y Configurar abre la empresa pedida", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const modulePage = read("../../app/tarifas/modulos/cupones/page.js");
  assert.match(modulePage, /Módulo activado para \$\{name\}\. Ya puede generar cupones\./);
  assert.match(modulePage, /href=\{`\/cupones\?generar=1&empresa=\$\{encodeURIComponent\(activated\.companyId\)\}`\}[^>]*>Generar cupones</);
  assert.match(modulePage, /\{fromSetup \? <Link href=\{`\/cupones\/configurar\?empresa=/);
  assert.doesNotMatch(modulePage, /router\.push|window\.location\.href\s*=/);
  const setup = read("../../components/cupones/CouponSetupClient.js");
  assert.match(setup, /get\("empresa"\)/);
  assert.match(setup, /exists\(wanted\) \? wanted :/);
});
