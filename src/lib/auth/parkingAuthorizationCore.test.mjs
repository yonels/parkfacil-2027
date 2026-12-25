import test from "node:test";
import assert from "node:assert/strict";
import { parkingCompanyId, parkingQueryScope, parkingRequiresOperatorAccess, requireAssignedOperator, requireParkingChildRow, supervisorIsCompanyAdmin } from "./parkingAuthorizationCore.mjs";
import { requirePermission } from "./apiAuthorizationCore.mjs";
import { PERMISSIONS } from "./permissions.mjs";

const root = { userId: "root", companyId: null, portal: "root", role: "platform_admin" };
const adminA = { userId: "admin-a", companyId: "company-a", portal: "client", role: "company_admin" };
const operatorA = { userId: "operator-a", companyId: "company-a", portal: "client", role: "operator" };
const terminalOperatorA = { ...operatorA, portal: "terminal" };

test("Root conserva alcance global", () => {
  assert.deepEqual(parkingQueryScope(root), { companyId: null, parkingIds: null });
  assert.equal(requirePermission(root, PERMISSIONS.PARKINGS_MANAGE), root);
});

test("company_admin queda filtrado por su empresa", () => {
  assert.deepEqual(parkingQueryScope(adminA), { companyId: "company-a", parkingIds: null });
  assert.equal(requirePermission(adminA, PERMISSIONS.PARKINGS_MANAGE), adminA);
});

test("operator queda limitado a IDs expresamente asignados", () => {
  assert.deepEqual(parkingQueryScope(operatorA, ["parking-a", "parking-a"]), { companyId: "company-a", parkingIds: ["parking-a"] });
  assert.deepEqual(parkingQueryScope(operatorA, []), { companyId: "company-a", parkingIds: [] });
});

test("operator Terminal conserva empresa y únicamente parkings asignados", () => {
  assert.deepEqual(parkingQueryScope(terminalOperatorA, ["parking-a", "parking-a"]), { companyId: "company-a", parkingIds: ["parking-a"] });
  assert.deepEqual(parkingQueryScope(terminalOperatorA, []), { companyId: "company-a", parkingIds: [] });
});

test("operator recibe 403 ante escritura aunque tenga parking asignado", () => {
  assert.throws(() => requirePermission(operatorA, PERMISSIONS.PARKINGS_MANAGE), (error) => error.status === 403 && error.code === "PERMISSION_FORBIDDEN");
});

test("un hijo ausente o cruzado se representa como 404", () => {
  assert.throws(() => requireParkingChildRow(adminA, null), (error) => error.status === 404 && error.code === "RESOURCE_NOT_FOUND");
  assert.deepEqual(requireParkingChildRow(adminA, { id: "level-a", parking_id: "parking-a" }), { id: "level-a", parking_id: "parking-a" });
});

test("solo permite asignar operadores activos de la empresa y parking", () => {
  const member = { user_id: "operator-a", company_id: "company-a", role: "operator", status: "active" };
  assert.equal(requireAssignedOperator(adminA, member, { parking_id: "parking-a" }), member);
  assert.throws(() => requireAssignedOperator(adminA, { ...member, company_id: "company-b" }, { parking_id: "parking-a" }), (error) => error.status === 404);
  assert.throws(() => requireAssignedOperator(adminA, member, null), (error) => error.status === 404);
});

// SOL-2026-12-14-001: Root no tiene empresa; el operador/supervisor debe ser de la empresa del estacionamiento.
const rootAdmin = { role: "platform_admin", portal: "root", companyId: null };

test("parkingCompanyId lee fila mapeada o cruda", () => {
  assert.equal(parkingCompanyId({ companyId: "company-a" }), "company-a");
  assert.equal(parkingCompanyId({ company_id: "company-b" }), "company-b");
  assert.equal(parkingCompanyId(null), null);
});

test("Root: el operador debe ser de la empresa del estacionamiento", () => {
  const member = { user_id: "operator-a", company_id: "company-a", role: "operator", status: "active" };
  assert.equal(requireAssignedOperator(rootAdmin, member, { parking_id: "parking-a" }, "company-a"), member);
  assert.throws(() => requireAssignedOperator(rootAdmin, { ...member, company_id: "company-b" }, { parking_id: "parking-a" }, "company-a"), (error) => error.status === 404);
});

test("Root: un administrador de otra empresa no puede ser supervisor", () => {
  const admin = { user_id: "admin-a", company_id: "company-a", role: "company_admin", status: "active" };
  assert.equal(supervisorIsCompanyAdmin(rootAdmin, admin, "company-a"), true);
  assert.throws(() => supervisorIsCompanyAdmin(rootAdmin, { ...admin, company_id: "company-b" }, "company-a"), (error) => error.status === 404);
  assert.throws(() => supervisorIsCompanyAdmin(rootAdmin, { ...admin, status: "inactive" }, "company-a"), (error) => error.status === 404);
  assert.equal(supervisorIsCompanyAdmin(rootAdmin, { ...admin, role: "operator" }, "company-a"), false);
});

test("administrador de empresa: no acepta supervisor de otra empresa", () => {
  const admin = { user_id: "admin-b", company_id: "company-b", role: "company_admin", status: "active" };
  assert.throws(() => supervisorIsCompanyAdmin(adminA, admin, "company-a"), (error) => error.status === 404);
});

test("Off Street no exige asignación del operador al estacionamiento; los demás tipos sí", () => {
  assert.equal(parkingRequiresOperatorAccess({ type: "OFF_STREET" }), false);
  assert.equal(parkingRequiresOperatorAccess({ type: "ON_STREET" }), true);
  assert.equal(parkingRequiresOperatorAccess(null), true);
});
