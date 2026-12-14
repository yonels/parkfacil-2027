import { AuthorizationError } from "./contextCore.mjs";
import { ROLES } from "./permissions.mjs";

export function parkingQueryScope(context, assignedParkingIds = []) {
  if (context?.role === ROLES.PLATFORM_ADMIN && context?.portal === "root") return { companyId: null, parkingIds: null };
  if (context?.role === ROLES.COMPANY_ADMIN && ["client", "terminal"].includes(context?.portal)) return { companyId: context.companyId, parkingIds: null };
  if (context?.role === ROLES.OPERATOR && ["client", "terminal"].includes(context?.portal)) return { companyId: context.companyId, parkingIds: [...new Set(assignedParkingIds)] };
  throw new AuthorizationError("PARKING_ACCESS_FORBIDDEN", 403, "No tienes permiso para acceder a estacionamientos.", context || null);
}

export function requireParkingChildRow(context, row) {
  if (!row) throw new AuthorizationError("RESOURCE_NOT_FOUND", 404, "No se encontró el recurso solicitado.", context || null);
  return row;
}

// Empresa dueña del estacionamiento (fila mapeada o fila cruda).
export function parkingCompanyId(parking) {
  return parking?.companyId ?? parking?.company_id ?? null;
}

// Root (platform_admin) no tiene empresa propia: el operador o supervisor de un
// turno o asignación debe ser de la empresa del estacionamiento (SOL-2026-12-14-001).
function memberCompanyAllowed(context, member, ownerCompanyId) {
  if (ownerCompanyId && member?.company_id !== ownerCompanyId) return false;
  return context?.role === ROLES.PLATFORM_ADMIN || member?.company_id === context?.companyId;
}

// Off Street: el operador puede trabajar en cualquier Off Street de su empresa
// (igual que el POS, SOL-2026-10-10-001); la asignación al estacionamiento solo
// se exige en los demás tipos (SOL-2026-12-14-001).
export function parkingRequiresOperatorAccess(parking) {
  return parking?.type !== "OFF_STREET";
}

export function requireAssignedOperator(context, member, assigned, ownerCompanyId = null) {
  const companyAllowed = memberCompanyAllowed(context, member, ownerCompanyId);
  if (!member || member.status !== "active" || member.role !== ROLES.OPERATOR || !companyAllowed || !assigned) {
    throw new AuthorizationError("RESOURCE_NOT_FOUND", 404, "No se encontró el operador solicitado.", context || null);
  }
  return member;
}

// Supervisor: administrador activo de la empresa del estacionamiento. Devuelve
// true si basta con eso; false si hay que validarlo como operador asignado.
export function supervisorIsCompanyAdmin(context, member, ownerCompanyId = null) {
  if (!member || member.status !== "active" || !memberCompanyAllowed(context, member, ownerCompanyId)) {
    throw new AuthorizationError("RESOURCE_NOT_FOUND", 404, "No se encontró el supervisor solicitado.", context || null);
  }
  return member.role === ROLES.COMPANY_ADMIN;
}
