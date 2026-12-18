"use client";

import { useEffect, useState } from "react";
import { authenticatedFetch } from "@/lib/supabaseBrowser";
import { crmProposalLabel, defaultCrmProposal, NO_CRM_PROPOSAL } from "@/lib/crm/crmProposalsCore.mjs";

// «N.º de propuesta CRM» elegido desde el CRM (SOL-2026-12-18-002). Busca por la
// empresa (Cupones) o por el estacionamiento (Pago liberado). Siempre ofrece «Sin
// propuesta en el CRM»: el usuario decidió dejar guardar sin propuesta.
export function CrmProposalField({ companyId = "", parkingId = "", value, onChange, onLoaded, label = "N.º de propuesta CRM", labelClassName = "", selectClassName = "" }) {
  const [state, setState] = useState({ loading: true, proposals: [], message: "" });
  useEffect(() => {
    let cancelled = false;
    const query = companyId ? `companyId=${encodeURIComponent(companyId)}` : `parkingId=${encodeURIComponent(parkingId)}`;
    const timer = window.setTimeout(async () => {
      setState({ loading: true, proposals: [], message: "" });
      try {
        const response = await authenticatedFetch(`/api/crm/propuestas?${query}`, { cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (!response.ok) throw new Error(body.error || "No fue posible consultar el CRM.");
        const proposals = body.data?.proposals || [];
        setState({ loading: false, proposals, message: body.data?.message || "" });
        onLoaded?.(proposals);
        onChange(defaultCrmProposal(proposals, value));
      } catch (error) { if (!cancelled) setState({ loading: false, proposals: [], message: error.message }); }
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // Solo al cambiar la empresa o el estacionamiento; value/onChange no deben volver a consultar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, parkingId]);
  const known = state.proposals.some((item) => item.number === value);
  return <label className={labelClassName}><span className="mb-1 block">{label}</span>
    <select value={value || NO_CRM_PROPOSAL} disabled={state.loading} onChange={(event) => onChange(event.target.value)} className={selectClassName}>
      {state.loading ? <option value={value || NO_CRM_PROPOSAL}>Consultando el CRM…</option> : null}
      {state.proposals.map((proposal) => <option key={proposal.number} value={proposal.number}>{crmProposalLabel(proposal)}</option>)}
      {!state.loading && value && !known ? <option value={value}>{value} (registrada antes)</option> : null}
      <option value={NO_CRM_PROPOSAL}>Sin propuesta en el CRM</option>
    </select>
    {state.message ? <small className="mt-1 block font-normal text-slate-500">{state.message}</small> : null}
  </label>;
}

// «Referencia del contrato»: la asigna ParkFacil al guardar (correlativo CUP-/PL-AAAA-NNNN).
export function ContractReferenceField({ current = "", label = "Referencia del contrato", labelClassName = "", inputClassName = "" }) {
  return <label className={labelClassName}><span className="mb-1 block">{label}</span>
    <input readOnly value={current || "Se asigna al guardar"} className={`${inputClassName} bg-slate-50 text-slate-600`}/>
    <small className="mt-1 block font-normal text-slate-500">Correlativo automático de ParkFacil; una nueva versión conserva la misma referencia.</small>
  </label>;
}
