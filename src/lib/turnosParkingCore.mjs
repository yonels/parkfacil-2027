// Off Street → Operación → Turnos (SOL-2026-10-29-005). Puro, sin red.

// Solo estacionamientos Off Street, activos primero y luego por código.
export function offStreetShiftParkings(parkings) {
  return (Array.isArray(parkings) ? parkings : [])
    .filter((parking) => parking?.type === "OFF_STREET")
    .sort((a, b) => Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") || String(a.code).localeCompare(String(b.code), "es"));
}

// El elegido por código (o id) si está en la lista; si no, el primero de la lista.
export function pickShiftParking(parkings, identifier) {
  const wanted = String(identifier || "").trim().toUpperCase();
  return (wanted && parkings.find((parking) => String(parking.code).toUpperCase() === wanted || String(parking.id).toUpperCase() === wanted)) || parkings[0] || null;
}

// Edición de turnos (SOL-2026-10-29-005). Un turno abierto solo se termina con
// «Cerrar turno» (cierre de caja): desde Editar no cambia de estado, operador ni
// fecha. Programado puede abrirse o cancelarse; cancelado puede reprogramarse.
export const SHIFT_STATUS_LABELS = { PROGRAMMED: "Programado", OPEN: "Abierto", CANCELLED: "Cancelado" };

export function shiftEditStatusOptions(currentStatus) {
  if (!currentStatus) return ["PROGRAMMED", "OPEN"];
  if (currentStatus === "OPEN") return ["OPEN"];
  if (currentStatus === "PROGRAMMED") return ["PROGRAMMED", "OPEN", "CANCELLED"];
  if (currentStatus === "CANCELLED") return ["CANCELLED", "PROGRAMMED"];
  return [];
}

// Opciones que ofrece la pantalla (SOL-2026-11-04-002): sin activar no se puede abrir un turno
// (regla del servidor, ver parkingActiveGuard), así que no se ofrece; un turno ya abierto la conserva.
export function shiftStatusOptionsForParking(currentStatus, parkingActive) {
  const options = shiftEditStatusOptions(currentStatus);
  return parkingActive || currentStatus === "OPEN" ? options : options.filter((status) => status !== "OPEN");
}

// null si el cambio es válido; si no, el motivo para mostrar.
export function shiftEditViolation(current, input) {
  if (!shiftEditStatusOptions(current?.status).includes(input?.status || "PROGRAMMED")) {
    return current?.status === "OPEN"
      ? "Un turno abierto no cambia de estado desde Editar: termínalo con «Cerrar turno»."
      : "Estado inválido para este turno.";
  }
  if (current?.status === "OPEN" && (input.operatorId !== current.operator_id || input.date !== current.shift_date)) {
    return "Un turno abierto no cambia de operador ni de fecha.";
  }
  return null;
}

// Listas «Operador» y «Supervisor» del formulario de turnos (SOL-2026-12-14-001).
// `users` viene de GET /api/usuarios, que en Root trae todas las empresas y roles.
// Operador: operador activo de la empresa del estacionamiento. En Off Street
// basta con eso, igual que en el POS, que deja elegir cualquier Off Street de
// la empresa (SOL-2026-10-10-001, alineado en SOL-2026-12-14-001); en otro
// tipo debe además tener acceso a ese estacionamiento.
// Supervisor: además, administradores activos de esa empresa.
// `keepIds`: valores ya guardados en el turno que se edita; se conservan aunque
// hoy no cumplan el filtro, para no perderlos en la pantalla.
function shiftPeopleBase(users, parking) {
  const companyId = parking?.companyId ?? parking?.company_id ?? null;
  return (Array.isArray(users) ? users : []).filter((user) => user?.estado === "active" && (!companyId || user.empresaId === companyId));
}

function isAssignedOperator(user, parking) {
  if (user.perfilPrincipal !== "operator") return false;
  if (parking?.type === "OFF_STREET") return true;
  return Array.isArray(user.estacionamientos) && user.estacionamientos.includes(parking?.id);
}

function withKept(list, users, keepIds) {
  const ids = new Set(list.map((user) => user.id));
  const kept = (Array.isArray(users) ? users : []).filter((user) => keepIds.includes(user?.id) && !ids.has(user.id));
  return [...list, ...kept].sort((a, b) => String(a.nombreCompleto || "").localeCompare(String(b.nombreCompleto || ""), "es"));
}

export function shiftOperatorOptions(users, parking, keepIds = []) {
  return withKept(shiftPeopleBase(users, parking).filter((user) => isAssignedOperator(user, parking)), users, keepIds.filter(Boolean));
}

export function shiftSupervisorOptions(users, parking, keepIds = []) {
  return withKept(shiftPeopleBase(users, parking).filter((user) => user.perfilPrincipal === "company_admin" || isAssignedOperator(user, parking)), users, keepIds.filter(Boolean));
}

// Operadores con un turno abierto en cualquier estacionamiento de la empresa (SOL-2026-12-24-002).
// `openShifts` viene del servidor; los del estacionamiento en pantalla se toman de `shifts`, que
// sigue lo que se crea o edita ahí. El turno que se edita no cuenta contra su propio operador.
export function busyShiftOperators({ openShifts = [], shifts = [], parking, editingShiftId = "" }) {
  const here = shifts.filter((shift) => ["OPEN", "CLOSING"].includes(shift.status))
    .map((shift) => ({ id: shift.id, operatorId: shift.operator_id, parkingId: parking?.id, parkingName: parking?.name, date: shift.shift_date }));
  const elsewhere = openShifts.filter((shift) => shift.parkingId !== parking?.id);
  return new Map([...elsewhere, ...here].filter((shift) => shift.id !== editingShiftId).map((shift) => [shift.operatorId, shift]));
}

export function busyShiftReason(shift) {
  const [, month, day] = String(shift?.date || "").split("-");
  return `turno abierto en ${shift?.parkingName || "otro estacionamiento"}${month && day ? ` desde el ${day}-${month}` : ""}`;
}

// Disponibles primero. Con turno abierto: no se puede elegir para abrir otro, sí para programar.
export function shiftOperatorChoices(operators, busy, status) {
  return operators
    .map((user) => {
      const shift = busy.get(user.id);
      return { id: user.id, label: shift ? `${user.nombreCompleto} · ${busyShiftReason(shift)}` : user.nombreCompleto, busy: Boolean(shift), disabled: Boolean(shift) && status === "OPEN" };
    })
    .sort((a, b) => Number(a.busy) - Number(b.busy));
}
