// Árbol de personas por empresa en Estacionamientos (SOL-2026-12-14-002).
// Lógica pura: agrupa administradores y operadores de una empresa, amplía la
// búsqueda de estacionamientos a personas y RUT, y arma los cuerpos que ya
// aceptan POST /api/usuarios y PATCH /api/usuarios/[id].

import { filterParkings } from "./estacionamientos.mjs";
import { extractDisplayUsername } from "./auth/accessUsernameDomain.mjs";

export const PEOPLE_ROLES = Object.freeze({ ADMIN: "company_admin", OPERATOR: "operator" });

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function byName(a, b) {
  return String(a.nombreCompleto || "").localeCompare(String(b.nombreCompleto || ""), "es");
}

function normalize(value) {
  return String(value || "").trim().toLocaleLowerCase("es");
}

// Usuario de acceso tal como lo ve la persona (sin el dominio técnico interno).
export function displayAccess(user) {
  return extractDisplayUsername(user?.usuarioAcceso || "");
}

export function companyPeople(users, companyId) {
  const mine = (Array.isArray(users) ? users : []).filter((user) => user?.empresaId === companyId);
  return {
    admins: mine.filter((user) => user.perfilPrincipal === PEOPLE_ROLES.ADMIN).sort(byName),
    operators: mine.filter((user) => user.perfilPrincipal === PEOPLE_ROLES.OPERATOR).sort(byName),
  };
}

// Empresas cuya razón social, RUT o personas (nombre o usuario de acceso)
// coinciden con el texto buscado.
export function companiesMatchingText(query, { users = [], companies = [] } = {}) {
  const q = normalize(query);
  const ids = new Set();
  if (!q) return ids;
  for (const company of Array.isArray(companies) ? companies : []) {
    const rut = [company.rutNumero, company.rutDv].filter(Boolean).join("-");
    const values = [company.razonSocial, company.nombreFantasia, rut, rut.replace(/-/g, ""), company.rut];
    if (values.some((value) => value && normalize(value).includes(q))) ids.add(company.id);
  }
  for (const user of Array.isArray(users) ? users : []) {
    if (![PEOPLE_ROLES.ADMIN, PEOPLE_ROLES.OPERATOR].includes(user?.perfilPrincipal)) continue;
    if ([user.nombreCompleto, user.usuarioAcceso, displayAccess(user)].some((value) => value && normalize(value).includes(q))) ids.add(user.empresaId);
  }
  return ids;
}

// Igual que filterParkings, pero el texto también encuentra la empresa por
// RUT, razón social o por sus administradores y operadores.
export function filterParkingsWithPeople(parkings, filters = {}, context = {}) {
  const base = filterParkings(parkings, { ...filters, search: "" });
  const query = normalize(filters.search);
  if (!query) return base;
  const direct = new Set(filterParkings(base, { search: query }).map((parking) => parking.id));
  const companyIds = companiesMatchingText(query, context);
  return base.filter((parking) => direct.has(parking.id) || companyIds.has(parking.companyId));
}

export function emptyPersonDraft(role) {
  return { nombreCompleto: "", usuarioAcceso: "", recoveryEmail: "", telefono: "", estado: "active", estacionamientos: [], perfilPrincipal: role };
}

export function draftFromUser(user) {
  return {
    nombreCompleto: user?.nombreCompleto || "",
    usuarioAcceso: displayAccess(user),
    recoveryEmail: user?.recoveryEmail || "",
    telefono: user?.telefono && user.telefono !== "Sin teléfono informado" ? user.telefono : "",
    estado: ["active", "pending", "inactive"].includes(user?.estado) ? user.estado : "active",
    estacionamientos: Array.isArray(user?.estacionamientos) ? [...user.estacionamientos] : [],
    perfilPrincipal: user?.perfilPrincipal,
  };
}

export function validatePersonDraft(draft, mode) {
  const errors = [];
  if (!String(draft?.nombreCompleto || "").trim()) errors.push("El nombre completo es obligatorio.");
  if (!String(draft?.usuarioAcceso || "").trim()) errors.push("El usuario de acceso es obligatorio.");
  const recovery = String(draft?.recoveryEmail || "").trim();
  if (mode === "create" && !recovery) errors.push("El correo de recuperación es obligatorio.");
  else if (recovery && !EMAIL_PATTERN.test(recovery)) errors.push("El correo de recuperación no es válido.");
  return errors;
}

// Cuerpo de POST /api/usuarios. Los estacionamientos solo se envían para
// operadores y solo los de la empresa (la API vuelve a validarlo).
export function createPersonPayload(draft, companyId, companyParkingIds = []) {
  const allowed = new Set(companyParkingIds);
  const role = draft.perfilPrincipal;
  return {
    fullName: String(draft.nombreCompleto || "").trim(),
    email: String(draft.usuarioAcceso || "").trim(),
    recoveryEmail: String(draft.recoveryEmail || "").trim().toLowerCase(),
    phone: String(draft.telefono || "").trim(),
    role,
    status: draft.estado || "active",
    companyId,
    parkingIds: role === PEOPLE_ROLES.OPERATOR ? (draft.estacionamientos || []).filter((id) => allowed.has(id)) : [],
  };
}

// Cuerpo de PATCH /api/usuarios/[id] con solo lo que cambió (null = nada).
export function updatePersonPayload(original, draft, companyParkingIds = []) {
  const before = draftFromUser(original);
  const payload = {};
  const nombre = String(draft.nombreCompleto || "").trim();
  if (nombre !== before.nombreCompleto) payload.nombreCompleto = nombre;
  const acceso = String(draft.usuarioAcceso || "").trim();
  if (acceso !== before.usuarioAcceso) payload.usuarioAcceso = acceso;
  const recovery = String(draft.recoveryEmail || "").trim().toLowerCase();
  if (recovery !== String(before.recoveryEmail || "").toLowerCase()) payload.recoveryEmail = recovery;
  const telefono = String(draft.telefono || "").trim();
  if (telefono !== before.telefono) payload.telefono = telefono;
  if (draft.estado !== before.estado) payload.estado = draft.estado;
  if (original?.perfilPrincipal === PEOPLE_ROLES.OPERATOR) {
    const allowed = new Set(companyParkingIds);
    // Se conservan los de otras empresas que tuviera (no se tocan desde aquí).
    const foreign = before.estacionamientos.filter((id) => !allowed.has(id));
    const next = [...new Set([...foreign, ...(draft.estacionamientos || []).filter((id) => allowed.has(id))])];
    const same = next.length === before.estacionamientos.length && next.every((id) => before.estacionamientos.includes(id));
    if (!same) payload.parkingIds = next;
  }
  return Object.keys(payload).length ? payload : null;
}

// Mensaje legible desde la respuesta de error de las APIs de usuarios.
export function apiErrorMessage(body, fallback) {
  const details = Array.isArray(body?.details) ? body.details : Object.values(body?.details || {});
  const texts = details.filter((value) => typeof value === "string");
  return texts.length ? texts.join(" ") : body?.error || fallback;
}
