import "server-only";
import { crmIntegrationConfig } from "./crmProposalsCore.mjs";
import { normalizeCrmContracts, pendingContracts } from "@/lib/companySetup/assistedSetupCore.mjs";

// Contratos firmados del CRM que faltan por habilitar (SOL-2026-12-24-002).
// Solo lectura. Si el CRM no responde devuelve la lista vacía y un aviso: la
// creación manual de empresas no depende de esta consulta.
export async function loadPendingContracts(db) {
  const config = crmIntegrationConfig();
  if (!config) return { available: false, contracts: [], message: "La conexión con el CRM no está configurada." };
  let contracts;
  try {
    const response = await fetch(`${config.baseUrl}/api/integracion/contratos-por-habilitar`, { headers: { Authorization: `Bearer ${config.secret}` }, cache: "no-store", signal: AbortSignal.timeout(8000) });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) throw new Error(`HTTP ${response.status}`);
    contracts = normalizeCrmContracts(body);
  } catch (error) {
    console.error("[crm:contratos-por-habilitar]", error?.message);
    return { available: false, contracts: [], message: "El CRM no respondió la consulta de contratos." };
  }
  const [companies, parkings] = await Promise.all([
    db.from("companies").select("id,business_name,trade_name,rut_number,rut_dv,notes"),
    db.from("parkings").select("description"),
  ]);
  if (companies.error) throw companies.error;
  if (parkings.error) throw parkings.error;
  return { available: true, contracts: pendingContracts(contracts, companies.data || [], parkings.data || []), message: "" };
}
