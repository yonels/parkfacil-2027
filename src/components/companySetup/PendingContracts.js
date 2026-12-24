"use client";
// «Por habilitar» (SOL-2026-12-24-002): contratos firmados del CRM que aún no
// tienen empresa o sucursal en ParkFacil. Preparar no crea nada.
import { useCallback, useEffect, useState } from "react";
import { FileSignature, RefreshCw } from "lucide-react";
import { authenticatedFetch } from "@/lib/supabaseBrowser";

const formatDate = (value) => {
  const [year, month, day] = String(value || "").slice(0, 10).split("-");
  return day ? `${day}-${month}-${year}` : "";
};

function ContractRow({ contract, children }) {
  const details = [contract.rut || "Sin RUT", contract.number, contract.signedOn ? `Firmado el ${formatDate(contract.signedOn)}` : "", contract.plan ? `Plan ${contract.plan}` : "Plan por elegir", contract.spaces ? `${contract.spaces} plazas` : ""].filter(Boolean);
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-bold text-[#041E42]">{contract.businessName || "Sin razón social"}</p>
        <p className="text-[13px] text-slate-600">{details.join(" · ")}</p>
        {!contract.rutValid ? <p className="text-xs font-semibold text-amber-700">El RUT del contrato no es válido: habrá que corregirlo.</p> : null}
      </div>
      {children}
    </li>
  );
}

export default function PendingContracts({ onPrepare, onBranch }) {
  const [state, setState] = useState({ loading: true, contracts: [], message: "" });

  const load = useCallback(async () => {
    setState((current) => ({ ...current, loading: true }));
    try {
      const response = await authenticatedFetch("/api/administracion/contratos-por-habilitar", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "No fue posible cargar los contratos por habilitar.");
      setState({ loading: false, contracts: body.data?.contracts || [], message: body.data?.message || "" });
    } catch (error) {
      setState({ loading: false, contracts: [], message: error.message });
    }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);

  const fresh = state.contracts.filter((item) => !item.company);
  const existing = state.contracts.filter((item) => item.company);
  return (
    <section aria-label="Contratos por habilitar" className="mb-5 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <FileSignature className="h-5 w-5 text-[#3150D8]" />
        <h2 className="font-extrabold text-[#041E42]">Por habilitar{fresh.length ? ` (${fresh.length})` : ""}</h2>
        <p className="hidden text-xs text-slate-500 sm:block">Contratos firmados en el CRM que aún no tienen empresa.</p>
        <button type="button" onClick={() => void load()} disabled={state.loading} title="Actualizar contratos" aria-label="Actualizar contratos" className="ml-auto grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${state.loading ? "animate-spin" : ""}`} /></button>
      </div>
      {state.message ? <p role="status" className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">{state.message} Puedes crear la empresa a mano con «Nueva empresa».</p> : null}
      {!state.message && !fresh.length ? <p className="mt-2 text-sm text-slate-500">{state.loading ? "Consultando el CRM…" : "No hay contratos firmados por habilitar."}</p> : null}
      {fresh.length ? (
        <ul className="mt-3 grid gap-2">
          {fresh.map((contract) => (
            <ContractRow key={contract.number} contract={contract}>
              <button type="button" onClick={() => onPrepare(contract)} className="rounded-full bg-[#3150D8] px-4 py-2 text-sm font-bold text-white hover:brightness-110">Preparar alta</button>
            </ContractRow>
          ))}
        </ul>
      ) : null}
      {existing.length ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-semibold text-slate-700">El RUT ya tiene empresa ({existing.length})</summary>
          <p className="mt-1 text-xs text-slate-500">No se crea otra empresa. Si el contrato es por otra ubicación, agrégala como sucursal.</p>
          <ul className="mt-2 grid gap-2">
            {existing.map((contract) => (
              <ContractRow key={contract.number} contract={contract}>
                <button type="button" onClick={() => onBranch(contract.company, contract)} className="rounded-full border border-[#3150D8] px-4 py-2 text-sm font-bold text-[#3150D8] hover:bg-indigo-50">Agregar sucursal</button>
              </ContractRow>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
