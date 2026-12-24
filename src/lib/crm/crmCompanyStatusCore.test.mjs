import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { companyForCrm, isCrmRequestAuthorized, parseCrmStatusChange, parseRutList, splitRut } from "./crmCompanyStatusCore.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const secret = "clave-de-prueba-larga";
const base = { companyId: "emp-x", rut: "76.628.230-K", actorEmail: "Gerencia@Example.test", status: "inactive", reasonCode: "UNPAID_INVOICES" };

test("la clave compartida falla cerrado", () => {
  assert.equal(isCrmRequestAuthorized(`Bearer ${secret}`, secret), true);
  assert.equal(isCrmRequestAuthorized(`Bearer ${secret}x`, secret), false);
  assert.equal(isCrmRequestAuthorized(secret, secret), false);
  assert.equal(isCrmRequestAuthorized("Bearer ", ""), false);
  assert.equal(isCrmRequestAuthorized("Bearer corta", "corta"), false);
  assert.equal(isCrmRequestAuthorized(null, undefined), false);
});

test("el RUT se lee con o sin puntos y guion", () => {
  for (const rut of ["76.628.230-K", "76628230k", "76628230-K"]) assert.deepEqual(splitRut(rut), { number: "76628230", dv: "K" });
  assert.equal(splitRut("sin rut"), null);
  assert.equal(parseRutList({ ruts: [] }).error !== undefined, true);
  assert.equal(parseRutList(null).error !== undefined, true);
  assert.equal(parseRutList({ ruts: ["76.628.230-K", ""] }).ruts.length, 1);
});

test("solo se gestionan clientes activos o inactivos", () => {
  const row = { id: "a", rut_number: "1", rut_dv: "9", business_name: "A", status: "active", relationship_type: "client" };
  assert.equal(companyForCrm(row).manageable, true);
  assert.equal(companyForCrm({ ...row, status: "onboarding" }).manageable, false);
  assert.equal(companyForCrm({ ...row, relationship_type: "administrator" }).manageable, false);
});

test("el cambio exige empresa, persona y motivo", () => {
  const change = parseCrmStatusChange(base);
  assert.equal(change.actorEmail, "gerencia@example.test");
  assert.equal(change.reasonCode, "UNPAID_INVOICES");
  for (const bad of [null, { ...base, companyId: "" }, { ...base, rut: "x" }, { ...base, actorEmail: "" }, { ...base, reasonCode: "" }, { ...base, status: "active" }]) {
    assert.ok(parseCrmStatusChange(bad).error);
  }
});

test("ambas rutas revisan la clave antes de leer la solicitud o la base", () => {
  for (const name of ["consulta", "estado"]) {
    const route = read(`../../app/api/integracion/empresas/${name}/route.js`);
    const auth = route.indexOf("isCrmRequestAuthorized(request");
    assert.ok(auth > 0 && auth < route.indexOf("request.json()") && auth < route.indexOf("getSupabaseAdminClient()"));
  }
});

test("la migración mantiene a Root con usuario y al CRM con correo", () => {
  const sql = read("../../../supabase/migrations/20261224210000_company_status_events_crm_origin.sql");
  assert.match(sql, /origin = 'ROOT' and actor_id is not null/);
  assert.match(sql, /p_origin text default 'ROOT'/);
  assert.match(sql, /revoke all on function public\.set_company_service_status/);
});
