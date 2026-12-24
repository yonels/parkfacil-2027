import "server-only";
import { companyRut, crmIntegrationConfig, crmProposalsUrl, normalizeCrmProposals } from "./crmProposalsCore.mjs";

// Propuestas del CRM de una empresa (SOL-2026-12-18-002), compartido por
// /api/crm/propuestas y «Contratar y activar» de Configurar cupones. Nunca lanza:
// sin RUT, sin configuración o con el CRM caído devuelve la lista vacía y un aviso.
export async function fetchCrmProposalsForCompany(db, companyId) {
  const { data: company, error } = await db.from("companies").select("id,rut_number,rut_dv").eq("id", companyId).maybeSingle();
  if (error || !company) return { found: false, configured: true, rut: null, proposals: [], message: "Empresa no encontrada." };
  const rut = companyRut(company);
  if (!rut) return { found: true, configured: true, rut: null, proposals: [], message: "La empresa no tiene RUT registrado: no se pueden buscar sus propuestas en el CRM." };
  const config = crmIntegrationConfig();
  if (!config) return { found: true, configured: false, rut, proposals: [], message: "La conexión con el CRM no está configurada." };
  try {
    const response = await fetch(crmProposalsUrl(config.baseUrl, rut), { headers: { Authorization: `Bearer ${config.secret}` }, cache: "no-store", signal: AbortSignal.timeout(8000) });
    const body = await response.json().catch(() => ({}));
    if (response.status === 400) return { found: true, configured: true, rut, proposals: [], message: "El RUT registrado de la empresa no es válido: corrígelo para buscar sus propuestas en el CRM." };
    if (!response.ok) {
      console.error("[crm:propuestas]", response.status, body?.mensaje || "");
      return { found: true, configured: true, rut, proposals: [], message: "El CRM no respondió la consulta de propuestas." };
    }
    const proposals = normalizeCrmProposals(body);
    return { found: true, configured: true, rut, proposals, message: proposals.length ? "" : "El CRM no tiene propuestas para el RUT de esta empresa." };
  } catch (fetchError) {
    console.error("[crm:propuestas]", fetchError?.name || fetchError);
    return { found: true, configured: true, rut, proposals: [], message: "No fue posible conectar con el CRM." };
  }
}
