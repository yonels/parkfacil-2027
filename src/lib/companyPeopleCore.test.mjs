import test from "node:test";
import assert from "node:assert/strict";
import { apiErrorMessage, companiesMatchingText, companyPeople, createPersonPayload, displayAccess, draftFromUser, emptyPersonDraft, filterParkingsWithPeople, updatePersonPayload, validatePersonDraft } from "./companyPeopleCore.mjs";

// SOL-2026-12-14-002: árbol de administradores y operadores por empresa.
const users = [
  { id: "op-b", nombreCompleto: "Bruno Operador", usuarioAcceso: "operdos@acceso.parkfacilapp.cl", empresaId: "emp-a", perfilPrincipal: "operator", estado: "active", estacionamientos: ["p-a1"], telefono: "Sin teléfono informado", recoveryEmail: null },
  { id: "op-a", nombreCompleto: "Ana Operadora", usuarioAcceso: "operuno@acceso.parkfacilapp.cl", empresaId: "emp-a", perfilPrincipal: "operator", estado: "pending", estacionamientos: [], telefono: "+56 9 1111 1111", recoveryEmail: "ana@correo.cl" },
  { id: "adm-a", nombreCompleto: "Carla Admin", usuarioAcceso: "carla@empresa-a.cl", empresaId: "emp-a", perfilPrincipal: "company_admin", estado: "active", estacionamientos: [] },
  { id: "insp-a", nombreCompleto: "Inspector A", usuarioAcceso: "insp@acceso.parkfacilapp.cl", empresaId: "emp-a", perfilPrincipal: "inspector", estado: "active", estacionamientos: [] },
  { id: "op-z", nombreCompleto: "Zoe Ramis", usuarioAcceso: "zoe@acceso.parkfacilapp.cl", empresaId: "emp-r", perfilPrincipal: "operator", estado: "active", estacionamientos: ["p-r"] },
];
const parkings = [
  { id: "p-a1", code: "PC-001", name: "Parking Centro", city: "Santiago", companyId: "emp-a", companyName: "Empresa A", status: "ACTIVE", type: "OFF_STREET" },
  { id: "p-r", code: "PF-003", name: "Urgencias", city: "Viña", companyId: "emp-r", companyName: "Clínica Ramis", status: "INACTIVE", type: "OFF_STREET" },
];
const companies = [
  { id: "emp-a", razonSocial: "Empresa A Spa", nombreFantasia: "Empresa A", rutNumero: "77991619", rutDv: "7" },
  { id: "emp-r", razonSocial: "Sociedad Ramis", nombreFantasia: "Clínica Ramis", rutNumero: "76345890", rutDv: "2" },
];

test("companyPeople separa administradores y operadores de la empresa, sin inspectores, por nombre", () => {
  const people = companyPeople(users, "emp-a");
  assert.deepEqual(people.admins.map((user) => user.id), ["adm-a"]);
  assert.deepEqual(people.operators.map((user) => user.id), ["op-a", "op-b"]);
  assert.deepEqual(companyPeople(undefined, "emp-a"), { admins: [], operators: [] });
});

test("displayAccess oculta el dominio técnico y deja los correos reales", () => {
  assert.equal(displayAccess(users[0]), "operdos");
  assert.equal(displayAccess(users[2]), "carla@empresa-a.cl");
});

test("la búsqueda encuentra la empresa por persona, usuario de acceso o RUT", () => {
  assert.deepEqual([...companiesMatchingText("zoe", { users, companies })], ["emp-r"]);
  assert.deepEqual([...companiesMatchingText("operuno", { users, companies })], ["emp-a"]);
  assert.deepEqual([...companiesMatchingText("76345890-2", { users, companies })], ["emp-r"]);
  assert.deepEqual([...companiesMatchingText("Inspector A", { users, companies })], []);
});

test("filterParkingsWithPeople suma coincidencias por persona sin saltarse los otros filtros", () => {
  const context = { users, companies };
  assert.deepEqual(filterParkingsWithPeople(parkings, { search: "ana operadora" }, context).map((p) => p.code), ["PC-001"]);
  assert.deepEqual(filterParkingsWithPeople(parkings, { search: "urgencias" }, context).map((p) => p.code), ["PF-003"]);
  assert.deepEqual(filterParkingsWithPeople(parkings, { search: "zoe", status: "ACTIVE" }, context).map((p) => p.code), []);
  assert.equal(filterParkingsWithPeople(parkings, {}, context).length, 2);
});

test("validación: crear exige correo de recuperación; modificar lo acepta vacío", () => {
  const draft = { ...emptyPersonDraft("operator"), nombreCompleto: "Nuevo", usuarioAcceso: "nuevo" };
  assert.deepEqual(validatePersonDraft(draft, "create"), ["El correo de recuperación es obligatorio."]);
  assert.deepEqual(validatePersonDraft(draft, "edit"), []);
  assert.deepEqual(validatePersonDraft({ ...draft, recoveryEmail: "malo" }, "edit"), ["El correo de recuperación no es válido."]);
  assert.equal(validatePersonDraft(emptyPersonDraft("operator"), "create").length, 3);
});

test("createPersonPayload: operador solo con estacionamientos de la empresa; administrador sin estacionamientos", () => {
  const op = { ...emptyPersonDraft("operator"), nombreCompleto: " Nuevo ", usuarioAcceso: "nuevo", recoveryEmail: "N@Correo.cl", estacionamientos: ["p-a1", "p-r"] };
  assert.deepEqual(createPersonPayload(op, "emp-a", ["p-a1"]), { fullName: "Nuevo", email: "nuevo", recoveryEmail: "n@correo.cl", phone: "", role: "operator", status: "active", companyId: "emp-a", parkingIds: ["p-a1"] });
  assert.deepEqual(createPersonPayload({ ...op, perfilPrincipal: "company_admin" }, "emp-a", ["p-a1"]).parkingIds, []);
});

test("updatePersonPayload envía solo lo que cambió y nada si no hubo cambios", () => {
  const original = users[0];
  const draft = draftFromUser(original);
  assert.equal(draft.telefono, "");
  assert.equal(updatePersonPayload(original, draft, ["p-a1"]), null);
  assert.deepEqual(updatePersonPayload(original, { ...draft, estado: "inactive", nombreCompleto: "Bruno O." }, ["p-a1"]), { nombreCompleto: "Bruno O.", estado: "inactive" });
  assert.deepEqual(updatePersonPayload(original, { ...draft, estacionamientos: [] }, ["p-a1"]), { parkingIds: [] });
});

test("updatePersonPayload conserva estacionamientos ajenos a la empresa", () => {
  const original = { ...users[0], estacionamientos: ["p-a1", "p-otro"] };
  assert.deepEqual(updatePersonPayload(original, { ...draftFromUser(original), estacionamientos: [] }, ["p-a1"]), { parkingIds: ["p-otro"] });
});

test("apiErrorMessage usa los detalles de validación si vienen", () => {
  assert.equal(apiErrorMessage({ error: "Datos incompletos", details: { email: "Usuario inválido." } }, "x"), "Usuario inválido.");
  assert.equal(apiErrorMessage({ error: "Ya existe" }, "x"), "Ya existe");
  assert.equal(apiErrorMessage(null, "Falló"), "Falló");
});
