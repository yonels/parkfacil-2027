// Propuestas del CRM para la contratación de módulos (SOL-2026-12-18-002).
// El «N.º de propuesta CRM» se elige entre las propuestas que el CRM tiene para el RUT
// de la empresa; si no hay, se guarda «Sin propuesta en el CRM» (decisión del usuario).
// Funciones puras: las usa la API Root /api/crm/propuestas y se prueban sin red.

export const NO_CRM_PROPOSAL = "";

// RUT de la empresa en 2027 (rut_number + rut_dv) → "77884232-7"; null si falta.
export function companyRut(company) {
  const number = String(company?.rut_number ?? "").replace(/\D/g, "");
  const dv = String(company?.rut_dv ?? "").trim().toUpperCase();
  if (!number || !/^[0-9K]$/.test(dv)) return null;
  return `${number}-${dv}`;
}

// Configuración de la integración: URL base del CRM y clave compartida.
export function crmIntegrationConfig(env = process.env) {
  const baseUrl = String(env?.CRM_INTEGRATION_URL || "").trim().replace(/\/+$/, "");
  const secret = String(env?.CRM_INTEGRATION_SECRET || "").trim();
  if (!/^https?:\/\//.test(baseUrl) || secret.length < 16) return null;
  return { baseUrl, secret };
}

export function crmProposalsUrl(baseUrl, rut) {
  return `${baseUrl}/api/integracion/propuestas?rut=${encodeURIComponent(rut)}`;
}

// Respuesta del CRM → lista segura para la pantalla (solo los campos esperados).
export function normalizeCrmProposals(body) {
  const list = Array.isArray(body?.propuestas) ? body.propuestas : [];
  return list
    .filter((item) => typeof item?.numero === "string" && item.numero.trim())
    .map((item) => ({
      number: item.numero.trim().slice(0, 80),
      status: String(item.estado || "").slice(0, 40),
      date: typeof item.fecha === "string" ? item.fecha : null,
      monthlyValue: Number.isFinite(Number(item.valorMensual)) && item.valorMensual !== null ? Number(item.valorMensual) : null,
    }));
}

// Propuesta que viene elegida: la actual si sigue en la lista; si no, la primera
// (el CRM las entrega con las aceptadas más recientes primero).
export function defaultCrmProposal(proposals, current = "") {
  const value = String(current || "").trim();
  if (value && proposals.some((item) => item.number === value)) return value;
  if (value && !proposals.length) return value;
  return proposals[0]?.number || NO_CRM_PROPOSAL;
}

export function crmProposalLabel(proposal) {
  const date = proposal.date ? new Date(proposal.date) : null;
  const when = date && Number.isFinite(date.getTime()) ? ` · ${date.toLocaleDateString("es-CL", { timeZone: "America/Santiago" })}` : "";
  return `${proposal.number}${proposal.status ? ` · ${proposal.status}` : ""}${when}`;
}
