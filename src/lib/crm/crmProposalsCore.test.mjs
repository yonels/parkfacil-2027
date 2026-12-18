import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { companyRut, crmIntegrationConfig, crmProposalLabel, crmProposalsUrl, defaultCrmProposal, normalizeCrmProposals } from "./crmProposalsCore.mjs";

test("RUT de la empresa desde rut_number + rut_dv", () => {
  assert.equal(companyRut({ rut_number: "77884232", rut_dv: "7" }), "77884232-7");
  assert.equal(companyRut({ rut_number: 10000013, rut_dv: "k" }), "10000013-K");
  assert.equal(companyRut({ rut_number: "", rut_dv: "7" }), null);
  assert.equal(companyRut({ rut_number: "1", rut_dv: "" }), null);
});

test("configuración: exige URL http(s) y clave de al menos 16 caracteres", () => {
  assert.deepEqual(crmIntegrationConfig({ CRM_INTEGRATION_URL: "https://crm.parkfacilapp.cl/", CRM_INTEGRATION_SECRET: "x".repeat(16) }), { baseUrl: "https://crm.parkfacilapp.cl", secret: "x".repeat(16) });
  assert.equal(crmIntegrationConfig({ CRM_INTEGRATION_URL: "crm.parkfacilapp.cl", CRM_INTEGRATION_SECRET: "x".repeat(16) }), null);
  assert.equal(crmIntegrationConfig({ CRM_INTEGRATION_URL: "https://crm", CRM_INTEGRATION_SECRET: "corta" }), null);
  assert.equal(crmProposalsUrl("https://crm.x", "77884232-7"), "https://crm.x/api/integracion/propuestas?rut=77884232-7");
});

test("propuestas: solo campos esperados, por defecto la primera o la ya guardada", () => {
  const list = normalizeCrmProposals({ propuestas: [{ numero: " PF-1 ", estado: "Aceptada", fecha: "2026-12-17T10:00:00Z", valorMensual: 2, correo: "x@y" }, { numero: "", estado: "x" }, { numero: "PF-2", estado: "Enviada", fecha: null, valorMensual: null }] });
  assert.deepEqual(list, [{ number: "PF-1", status: "Aceptada", date: "2026-12-17T10:00:00Z", monthlyValue: 2 }, { number: "PF-2", status: "Enviada", date: null, monthlyValue: null }]);
  assert.deepEqual(normalizeCrmProposals({}), []);
  assert.equal(defaultCrmProposal(list, ""), "PF-1");
  assert.equal(defaultCrmProposal(list, "PF-2"), "PF-2");
  assert.equal(defaultCrmProposal(list, "VIEJA"), "PF-1");
  assert.equal(defaultCrmProposal([], "VIEJA"), "VIEJA");
  assert.equal(defaultCrmProposal([], ""), "");
  assert.match(crmProposalLabel(list[0]), /^PF-1 · Aceptada · 17-12-2026$/);
});

test("migración: correlativo CUP/PL por año y la nueva versión conserva la referencia", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261218200000_module_contract_reference_sequence.sql", import.meta.url), "utf8");
  assert.match(sql, /on conflict \(module, year\) do update set last_value = c\.last_value \+ 1/);
  assert.match(sql, /lpad\(v_value::text, 4, '0'\)/);
  assert.match(sql, /before insert on public\.coupon_module_contracts/);
  assert.match(sql, /before insert on public\.released_payment_contracts/);
  assert.match(sql, /where company_id = new\.company_id and contract_reference ~ '\^CUP-/);
  assert.match(sql, /where parking_id = new\.parking_id and contract_reference ~ '\^PL-/);
  assert.match(sql, /revoke all on function public\.next_module_contract_reference/);
});
