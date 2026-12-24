import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { branchFromContract, buildBranchPayload, contractFromDraft, contractNumbersInNote, draftFromContract, draftWouldBeLost, missingAssistedFields, normalizeCrmContracts, pendingContracts, validateBranch } from "./assistedSetupCore.mjs";
import { buildCompanyCreatePayload, emptyWizardDraft, restoreWizardDraft, validateDraftStep } from "./companySetupWizardCore.mjs";

const raw = (extra = {}) => ({
  numero: "CT-PF-2026-000101", estado: "Firmado", fechaFirma: "2026-12-20", rut: "76543210-3", razonSocial: "Demo SpA", giro: "Estacionamientos", correo: "info@parkfacil.cl",
  telefono: "+56 9 1234 5678", direccion: "Calle 1", comuna: "Providencia", ciudad: "Santiago", region: "Metropolitana", representante: "Ana Demo", plan: "business", planContrato: "", plazas: 80, solicitud: "sol-1",
  estacionamiento: { nombre: "Centro", direccion: "Calle 2", comuna: "Ñuñoa", ciudad: "Santiago", region: "Metropolitana" }, ...extra,
});
const contract = (extra) => normalizeCrmContracts({ contratos: [raw(extra)] })[0];

test("criterio 1: contrato con solicitud llena los pasos 1–3 y pasan la validación", () => {
  const draft = draftFromContract(contract());
  assert.deepEqual(missingAssistedFields(draft), []);
  for (const step of [1, 2, 3]) assert.deepEqual(validateDraftStep(step, draft), {});
  assert.deepEqual(draft.done, { 1: false, 2: false, 3: false });
  assert.equal(draft.company.rut, "76.543.210-3");
  assert.equal(draft.company.plan, "Profesional");
  assert.equal(draft.parking.address, "Calle 2");
});

test("criterio 2: sin solicitud se marca lo que falta y no se inventa el plan", () => {
  const draft = draftFromContract(contract({ plan: null, planContrato: "50 plazas", plazas: null, solicitud: null, representante: "", estacionamiento: {} }));
  assert.deepEqual(missingAssistedFields(draft).map((item) => item.label), ["plan", "nombre del estacionamiento", "nombre del administrador"]);
  assert.equal(draft.origin.parkingFromCompany, true);
  assert.equal(draft.parking.address, "Calle 1");
  assert.ok(validateDraftStep(1, draft).plan);
});

test("criterio 3: descarta contratos no firmados aunque el CRM los enviara", () => {
  const list = ["Borrador", "Enviado", "Pendiente de firma", "Anulado", "Vigente"].map((estado) => raw({ estado }));
  assert.deepEqual(normalizeCrmContracts({ contratos: list }).map((item) => item.status), ["Vigente"]);
  assert.deepEqual(normalizeCrmContracts(null), []);
});

test("criterio 4: RUT existente → empresa enlazada; habilitados por nota salen de la lista", () => {
  const companies = [{ id: "emp-1", business_name: "Demo", rut_number: "76543210", rut_dv: "3", notes: "" }];
  assert.deepEqual(pendingContracts([contract()], companies)[0].company, { id: "emp-1", name: "Demo" });
  assert.equal(pendingContracts([contract()], [])[0].company, null);
  assert.equal(pendingContracts([contract()], [{ ...companies[0], notes: "Contrato CRM CT-PF-2026-000101 · Solicitud web sol-1" }]).length, 0);
  assert.equal(pendingContracts([contract()], companies, [{ description: "Sucursal de la empresa. Contrato CRM CT-PF-2026-000101" }]).length, 0);
  assert.deepEqual(contractNumbersInNote("Contrato CRM CT-1 · x\nContrato CRM CT-2"), ["CT-1", "CT-2"]);
  assert.equal(pendingContracts([contract()], [{ ...companies[0], notes: "Contrato CRM CT-PF-2026-0001012" }]).length, 1);
});

test("sucursal: misma empresa, en Borrador y con la nota del contrato", () => {
  const item = contract();
  const branch = { ...branchFromContract(item), code: "PF-101" };
  assert.equal(branch.address, "Calle 2, Ñuñoa");
  assert.deepEqual(validateBranch(branch), {});
  assert.match(validateBranch(branch, ["CENTRO"]).name, /ya tiene/);
  const payload = buildBranchPayload(branch, { id: "emp-1", name: "Demo" }, item);
  assert.equal(payload.companyId, "emp-1");
  assert.equal(payload.status, "DRAFT");
  assert.deepEqual(contractNumbersInNote(payload.description), ["CT-PF-2026-000101"]);
  assert.equal(buildBranchPayload(branch, { id: "emp-1", name: "Demo" }).description, "Sucursal de la empresa.");
});

test("criterio 5: el envío lleva plan, región, representante y nota", () => {
  const payload = buildCompanyCreatePayload(draftFromContract(contract()));
  assert.equal(payload.plan, "Profesional");
  assert.equal(payload.region, "Metropolitana");
  assert.equal(payload.legalRepresentative, "Ana Demo");
  assert.equal(payload.notes, "Contrato CRM CT-PF-2026-000101 · Solicitud web sol-1");
  assert.equal(payload.operators.length, 2);
  assert.equal("notes" in buildCompanyCreatePayload(emptyWizardDraft()), false);
});

test("borrador anterior: se completa al leerlo y solo se avisa si se perdería algo", () => {
  const old = restoreWizardDraft({ company: { businessName: "Vieja" }, done: { 1: true } });
  assert.equal(old.company.plan, "");
  assert.equal(old.done[2], false);
  assert.equal(draftWouldBeLost(old, "CT-1"), true);
  assert.equal(draftWouldBeLost(emptyWizardDraft(), "CT-1"), false);
  assert.equal(draftWouldBeLost({ ...old, createdCompanyId: "emp-1" }, "CT-1"), false);
  assert.equal(draftWouldBeLost(draftFromContract(contract()), "CT-PF-2026-000101"), false);
  assert.equal(contractFromDraft(old), null);
  assert.equal(contractFromDraft(draftFromContract(contract())).number, "CT-PF-2026-000101");
});

test("criterio 6: la ruta exige Root antes de consultar y solo lee", async () => {
  const route = await readFile(new URL("../../app/api/administracion/contratos-por-habilitar/route.js", import.meta.url), "utf8");
  assert.ok(route.indexOf("requirePlatformAdmin(authorization.context)") < route.indexOf("loadPendingContracts(getSupabaseAdminClient())"));
  const server = await readFile(new URL("../crm/crmContractsServer.js", import.meta.url), "utf8");
  assert.doesNotMatch(server, /\.(insert|update|upsert|delete)\(/);
});

test("el correo del representante llega desde el contrato, se puede corregir y viaja al crear (copia del correo)", () => {
  const [contract] = normalizeCrmContracts({ contratos: [raw({ representanteCorreo: "gerencia@demo.cl", plazas: 80 })] });
  const draft = draftFromContract(contract);
  assert.equal(draft.company.representativeEmail, "gerencia@demo.cl");
  assert.equal(buildCompanyCreatePayload(draft).representativeEmail, "gerencia@demo.cl");
  assert.equal(buildCompanyCreatePayload(draft).contractedSpaces, 80);
  assert.ok(validateDraftStep(1, { ...draft, company: { ...draft.company, representativeEmail: "malo" } }).representativeEmail);
  assert.equal(validateDraftStep(1, { ...draft, company: { ...draft.company, representativeEmail: "" } }).representativeEmail, undefined);
  assert.equal(draftFromContract(normalizeCrmContracts({ contratos: [raw()] })[0]).company.representativeEmail, "");
});
