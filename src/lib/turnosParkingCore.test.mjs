import test from "node:test";
import assert from "node:assert/strict";
import { busyShiftOperators, busyShiftReason, offStreetShiftParkings, pickShiftParking, shiftEditStatusOptions, shiftEditViolation, shiftOperatorChoices, shiftOperatorOptions, shiftStatusOptionsForParking, shiftSupervisorOptions } from "./turnosParkingCore.mjs";

// Caso real ParkFacil Operaciones (2026-10-29): AAA es On Street y salía primero.
const parkings = [
  { id: "p-aaa", code: "AAA", name: "Parking 2", type: "ON_STREET", status: "ACTIVE" },
  { id: "p-pc", code: "PC-001", name: "Parking Centro", type: "OFF_STREET", status: "ACTIVE" },
  { id: "p-ps", code: "PS-003", name: "Parking Sur", type: "OFF_STREET", status: "INACTIVE" },
];

test("Turnos Off Street: solo estacionamientos Off Street, activos primero", () => {
  assert.deepEqual(offStreetShiftParkings(parkings).map((parking) => parking.code), ["PC-001", "PS-003"]);
});

test("sin estacionamiento elegido se carga el primer Off Street activo", () => {
  assert.equal(pickShiftParking(offStreetShiftParkings(parkings), "").code, "PC-001");
});

test("un estacionamiento On Street en la URL no se carga en Turnos Off Street", () => {
  assert.equal(pickShiftParking(offStreetShiftParkings(parkings), "AAA").code, "PC-001");
});

test("el elegido se respeta por código o id", () => {
  const list = offStreetShiftParkings(parkings);
  assert.equal(pickShiftParking(list, "ps-003").code, "PS-003");
  assert.equal(pickShiftParking(list, "p-ps").code, "PS-003");
  assert.equal(pickShiftParking([], "PC-001"), null);
});

test("Editar: estados permitidos según el estado actual del turno", () => {
  assert.deepEqual(shiftEditStatusOptions(null), ["PROGRAMMED", "OPEN"]);
  assert.deepEqual(shiftEditStatusOptions("OPEN"), ["OPEN"]);
  assert.deepEqual(shiftEditStatusOptions("PROGRAMMED"), ["PROGRAMMED", "OPEN", "CANCELLED"]);
  assert.deepEqual(shiftEditStatusOptions("CANCELLED"), ["CANCELLED", "PROGRAMMED"]);
  assert.deepEqual(shiftEditStatusOptions("CLOSED"), []);
});

test("Editar: un turno abierto no vuelve a programado ni cambia de operador o fecha", () => {
  const open = { status: "OPEN", operator_id: "op-1", shift_date: "2026-10-27" };
  assert.equal(shiftEditViolation(open, { status: "OPEN", operatorId: "op-1", date: "2026-10-27" }), null);
  assert.match(shiftEditViolation(open, { status: "PROGRAMMED", operatorId: "op-1", date: "2026-10-27" }), /Cerrar turno/);
  assert.match(shiftEditViolation(open, { status: "OPEN", operatorId: "op-2", date: "2026-10-27" }), /operador ni de fecha/);
  assert.match(shiftEditViolation(open, { status: "OPEN", operatorId: "op-1", date: "2026-10-28" }), /operador ni de fecha/);
});

test("Editar: un programado puede abrirse o cancelarse; un cerrado no se edita", () => {
  const programmed = { status: "PROGRAMMED", operator_id: "op-1", shift_date: "2026-10-27" };
  assert.equal(shiftEditViolation(programmed, { status: "OPEN", operatorId: "op-2", date: "2026-10-28" }), null);
  assert.equal(shiftEditViolation(programmed, { status: "CANCELLED", operatorId: "op-1", date: "2026-10-27" }), null);
  assert.ok(shiftEditViolation({ status: "CLOSED" }, { status: "CLOSED" }));
});

// SOL-2026-11-04-002: sin activar no se ofrece «Abierto».
test("shiftStatusOptionsForParking: sin activar no ofrece Abierto; activo, sin cambios", () => {
  assert.deepEqual(shiftStatusOptionsForParking(null, false), ["PROGRAMMED"]);
  assert.deepEqual(shiftStatusOptionsForParking("PROGRAMMED", false), ["PROGRAMMED", "CANCELLED"]);
  assert.deepEqual(shiftStatusOptionsForParking("OPEN", false), ["OPEN"]);
  assert.deepEqual(shiftStatusOptionsForParking(null, true), ["PROGRAMMED", "OPEN"]);
  assert.deepEqual(shiftStatusOptionsForParking("PROGRAMMED", true), ["PROGRAMMED", "OPEN", "CANCELLED"]);
});

// SOL-2026-12-14-001: en Root /api/usuarios trae todas las empresas y roles.
const ramis = { id: "p-ramis", code: "PF-003", companyId: "emp-ramis", type: "OFF_STREET" };
const people = [
  { id: "op-ramis", nombreCompleto: "Operador Ramis", empresaId: "emp-ramis", perfilPrincipal: "operator", estado: "active", estacionamientos: ["p-ramis"] },
  { id: "op-ramis-otro", nombreCompleto: "Operador otro recinto", empresaId: "emp-ramis", perfilPrincipal: "operator", estado: "active", estacionamientos: ["p-otro"] },
  { id: "op-ramis-inactivo", nombreCompleto: "Operador inactivo", empresaId: "emp-ramis", perfilPrincipal: "operator", estado: "inactive", estacionamientos: ["p-ramis"] },
  { id: "adm-ramis", nombreCompleto: "Admin Ramis", empresaId: "emp-ramis", perfilPrincipal: "company_admin", estado: "active", estacionamientos: [] },
  { id: "insp-ramis", nombreCompleto: "Inspector Ramis", empresaId: "emp-ramis", perfilPrincipal: "inspector", estado: "active", estacionamientos: [] },
  { id: "op-otra", nombreCompleto: "Operador otra empresa", empresaId: "emp-001", perfilPrincipal: "operator", estado: "active", estacionamientos: ["p-ramis"] },
  { id: "adm-otra", nombreCompleto: "Admin otra empresa", empresaId: "emp-001", perfilPrincipal: "company_admin", estado: "active", estacionamientos: [] },
];

test("Off Street: operadores activos de la empresa, con o sin asignación (igual que el POS)", () => {
  assert.deepEqual(shiftOperatorOptions(people, ramis).map((user) => user.id), ["op-ramis-otro", "op-ramis"]);
});

test("Off Street: supervisor = administradores activos de la empresa y sus operadores activos", () => {
  assert.deepEqual(shiftSupervisorOptions(people, ramis).map((user) => user.id), ["adm-ramis", "op-ramis-otro", "op-ramis"]);
});

test("otro tipo de estacionamiento: el operador debe tener acceso a él", () => {
  const onStreet = { ...ramis, type: "ON_STREET" };
  assert.deepEqual(shiftOperatorOptions(people, onStreet).map((user) => user.id), ["op-ramis"]);
  assert.deepEqual(shiftSupervisorOptions(people, onStreet).map((user) => user.id), ["adm-ramis", "op-ramis"]);
});

test("al editar se conserva el valor ya guardado aunque no cumpla el filtro", () => {
  assert.deepEqual(shiftOperatorOptions(people, ramis, ["op-ramis-inactivo"]).map((user) => user.id), ["op-ramis-inactivo", "op-ramis-otro", "op-ramis"]);
  assert.deepEqual(shiftSupervisorOptions(people, ramis, [null]).map((user) => user.id), ["adm-ramis", "op-ramis-otro", "op-ramis"]);
});

test("sin lista de usuarios no falla", () => {
  assert.deepEqual(shiftOperatorOptions(undefined, ramis), []);
});

test("operador con turno abierto: último, con motivo, y solo bloqueado para abrir otro (SOL-2026-12-24-002)", () => {
  const parking = { id: "p2", name: "Parking Sur" };
  const operators = [{ id: "ana", nombreCompleto: "Ana" }, { id: "beto", nombreCompleto: "Beto" }, { id: "caro", nombreCompleto: "Caro" }];
  const openShifts = [{ id: "s1", operatorId: "ana", parkingId: "p1", parkingName: "Parking Centro", date: "2026-11-04" }, { id: "viejo", operatorId: "caro", parkingId: "p2", parkingName: "Parking Sur", date: "2026-12-01" }];
  const shifts = [{ id: "s2", operator_id: "beto", status: "OPEN", shift_date: "2026-12-24" }, { id: "viejo", operator_id: "caro", status: "CLOSED", shift_date: "2026-12-01" }];
  const busy = busyShiftOperators({ openShifts, shifts, parking });
  const open = shiftOperatorChoices(operators, busy, "OPEN");
  assert.deepEqual(open.map((item) => [item.id, item.disabled]), [["caro", false], ["ana", true], ["beto", true]]);
  assert.equal(open[1].label, "Ana · turno abierto en Parking Centro desde el 04-11");
  assert.ok(shiftOperatorChoices(operators, busy, "PROGRAMMED").every((item) => !item.disabled));
  assert.equal(busyShiftOperators({ openShifts, shifts, parking, editingShiftId: "s2" }).has("beto"), false);
  assert.equal(busyShiftReason({}), "turno abierto en otro estacionamiento");
});
