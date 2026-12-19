"use client";

// «Configurar cupones» (SOL-2026-12-18-002): árbol Empresa → Tiendas con los 6 pasos
// para dejar una empresa usando cupones, al estilo de «Configurar empresa». Cada paso
// dice si está completo, falta o está bloqueado, y lleva a donde se hace. Root puede
// «Contratar y activar» en un clic (propuesta e importe desde el CRM).
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Lock, RefreshCw, Search } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import PageHeader from "@/components/ui/PageHeader";
import { authenticatedFetch } from "@/lib/supabaseBrowser";
import { crmProposalLabel } from "@/lib/crm/crmProposalsCore.mjs";
import { quickBenefitText, VALIDITY_PRESETS } from "@/lib/cupones/couponQuickCreate.mjs";
import { setupProgress, couponSetupMatches } from "@/lib/cupones/couponSetupCore.mjs";

const LOOK = {
  ok: { chip: "✓ Completo", chipClass: "bg-emerald-100 text-emerald-800", num: "bg-emerald-700", box: "border-emerald-200 bg-white", dot: "bg-emerald-600", mark: "✓" },
  warn: { chip: "! Falta", chipClass: "bg-amber-100 text-amber-800", num: "bg-amber-600", box: "border-amber-200 bg-amber-50/50", dot: "bg-amber-500", mark: "!" },
  optional: { chip: "Opcional", chipClass: "bg-slate-100 text-slate-600", num: "bg-slate-400", box: "border-slate-200 bg-white", dot: "bg-slate-300", mark: "" },
  lock: { chip: "Bloqueado", chipClass: "bg-slate-100 text-slate-500", num: "bg-slate-300", box: "border-slate-200 bg-slate-50", dot: "bg-slate-300", mark: "" },
};
const primary = "inline-flex min-h-11 items-center justify-center rounded-full bg-[#3150D8] px-4 text-sm font-semibold text-white disabled:opacity-50";
const secondary = "inline-flex min-h-11 items-center justify-center rounded-full border border-[#BFD2FF] bg-white px-4 text-sm font-semibold text-[#3150D8] disabled:opacity-50";
const inputClass = "min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm";

const generateHref = (companyId, storeId = "") => `/cupones?generar=1&empresa=${encodeURIComponent(companyId)}${storeId ? `&tienda=${encodeURIComponent(storeId)}` : ""}`;
const batchHref = (storeId, action) => `/cupones?lote=${encodeURIComponent(storeId)}&accion=${action}`;
const moduleHref = (companyId) => `/tarifas/modulos/cupones?empresa=${encodeURIComponent(companyId)}`;
const lastText = (last) => (last ? `${last.quantity} × ${quickBenefitText(last.benefitType, last.value)}, ${VALIDITY_PRESETS.find((preset) => preset.id === last.validity)?.label.toLowerCase() || ""}` : "sin lotes en pesos o %");

export default function CouponSetupClient() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState({ companyId: "", storeId: "" });
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await authenticatedFetch("/api/cupones/configurar", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "No fue posible cargar la configuración de cupones.");
      setData(body.data);
      // ?empresa=<id> (SOL-2026-12-18-002, desde «Activar módulo»): abre esa empresa.
      const wanted = new URLSearchParams(window.location.search).get("empresa") || "";
      const exists = (id) => body.data.companies.some((company) => company.id === id);
      setSelected((current) => (exists(current.companyId) ? current : { companyId: exists(wanted) ? wanted : body.data.companies[0]?.id || "", storeId: "" }));
    } catch (cause) { setError(cause.message); } finally { setLoading(false); }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);

  const isRoot = data?.isRoot === true;
  const companies = useMemo(() => {
    return (data?.companies || []).filter((company) => couponSetupMatches(company, filter));
  }, [data, filter]);
  const company = (data?.companies || []).find((item) => item.id === selected.companyId) || null;
  const store = company?.stores.find((item) => item.id === selected.storeId) || null;

  return <AppShell title="Configurar cupones" description="Paso a paso por empresa">
    <div className="space-y-5">
      <PageHeader title="Configurar cupones" description="Paso a paso por empresa: qué está listo, qué falta y dónde se hace." actions={[<button key="reload" type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-full border border-white bg-white px-4 py-2 text-sm font-semibold text-[#3150D8] disabled:opacity-60"><RefreshCw className="h-4 w-4"/>Actualizar</button>]}/>
      {error ? <p className="rounded-2xl bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</p> : null}
      {flash ? <p className={`rounded-2xl p-3 text-sm font-semibold ${flash.startsWith("!") ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>{flash.replace(/^!/, "")}</p> : null}
      {data && isRoot && !data.couponsEnabled ? <p className="rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">Cupones está apagado en este ambiente (COUPONS_ENABLED): los clientes no ven el módulo.</p> : null}
      {loading && !data ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-500">Cargando…</p> : null}
      {data ? <div className="flex flex-wrap items-start gap-5">
        <aside className="w-full flex-[1_1_280px] space-y-2 rounded-3xl border bg-white p-4 md:max-w-[340px]">
          <p className="text-xs font-bold tracking-widest text-slate-500">{isRoot ? "EMPRESAS" : "MI EMPRESA"}</p>
          {isRoot ? <label className="flex items-center gap-2 rounded-xl border px-3 py-2"><Search className="h-4 w-4 text-[#3150D8]"/><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Buscar empresa, razón social, RUT o tienda" className="w-full text-sm outline-none"/></label> : null}
          <div className="max-h-[70vh] space-y-2 overflow-y-auto pr-1">
            {companies.map((item) => <div key={item.id} className="space-y-1">
              <button type="button" onClick={() => setSelected({ companyId: item.id, storeId: "" })} className={`w-full rounded-2xl border px-3 py-2 text-left ${selected.companyId === item.id && !selected.storeId ? "border-[#3150D8] bg-blue-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
                <span className="block text-sm font-bold text-[#041E42]">{item.name}</span>
                {item.businessName && item.businessName.toLowerCase() !== item.name.toLowerCase() ? <span className="block truncate text-xs text-slate-500" title={item.businessName}>{item.businessName}</span> : null}
                <span className="mt-1.5 flex gap-1" aria-label={`${setupProgress(item.steps).done} de ${setupProgress(item.steps).total} pasos completos`}>{item.steps.map((step) => <i key={step.key} title={`${step.n} · ${step.name}`} className={`grid h-4 w-4 place-items-center rounded-[5px] text-[9px] font-extrabold not-italic text-white ${LOOK[step.state].dot}`}>{LOOK[step.state].mark}</i>)}</span>
              </button>
              {item.stores.map((itemStore) => <button key={itemStore.id} type="button" onClick={() => setSelected({ companyId: item.id, storeId: itemStore.id })} className={`ml-4 block w-[calc(100%-1rem)] rounded-xl border px-3 py-2 text-left text-sm ${selected.storeId === itemStore.id ? "border-[#3150D8] bg-blue-50" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>└ {itemStore.name} · {itemStore.issued} emitidos</button>)}
            </div>)}
            {!companies.length ? <p className="p-2 text-sm text-slate-500">Sin resultados.</p> : null}
          </div>
        </aside>
        <main className="min-w-0 flex-[999_1_560px] space-y-4">
          {company && !store ? <CompanySteps company={company} isRoot={isRoot} onDone={(text) => { setFlash(text); void load(); }}/> : null}
          {company && store ? <StoreDetail company={company} store={store}/> : null}
          <p className="text-sm text-slate-500">{isRoot ? "Root ve los 6 pasos y todas las empresas; el administrador del cliente ve solo su empresa y los pasos 5 y 6. Los pasos 1 a 4 se completan una sola vez." : "Los pasos de contratación y activación los hace ParkFacil. Aquí ves tus tiendas y cupones."}</p>
        </main>
      </div> : null}
    </div>
  </AppShell>;
}

function CompanySteps({ company, isRoot, onDone }) {
  const progress = setupProgress(company.steps);
  const showQuick = isRoot && company.offStreet && company.steps.some((step) => step.key === "contratacion" && step.state !== "ok");
  return <section className="space-y-3 rounded-3xl border bg-white p-5">
    <div>
      <h2 className="text-xl font-bold text-[#041E42]">{company.name}</h2>
      <p className="text-sm text-slate-500">{progress.done} de {progress.total} pasos completos{progress.done === progress.total ? " · lista para usar cupones" : ""}</p>
    </div>
    {showQuick ? <QuickContract company={company} onDone={onDone}/> : null}
    {company.steps.map((step) => <div key={step.key} className={`flex flex-wrap items-center gap-3 rounded-2xl border p-4 ${LOOK[step.state].box}`}>
      <span className={`grid h-9 w-9 place-items-center rounded-xl text-sm font-extrabold text-white ${LOOK[step.state].num}`}>{step.n}</span>
      <div className="min-w-0 flex-[1_1_260px]">
        <p className="text-xs font-semibold text-slate-500">{step.question}</p>
        <p className="font-bold text-[#041E42]">{step.name}</p>
        <p className="mt-1 text-sm text-slate-600">{step.detail}</p>
      </div>
      <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold ${LOOK[step.state].chipClass}`}>{step.state === "lock" ? <Lock className="h-3 w-3"/> : null}{LOOK[step.state].chip}</span>
      {step.state !== "lock" ? <StepAction step={step} company={company} isRoot={isRoot} onDone={onDone}/> : null}
    </div>)}
  </section>;
}

function StepAction({ step, company, isRoot, onDone }) {
  const [busy, setBusy] = useState(false);
  // La tienda con el lote más reciente (en pesos o %).
  const lastStore = company.stores.filter((store) => store.last).sort((a, b) => String(b.lastAt || "").localeCompare(String(a.lastAt || "")))[0] || null;
  async function activate() {
    setBusy(true);
    try {
      const response = await authenticatedFetch(`/api/cupones/modulo/${encodeURIComponent(company.id)}/estado`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: true, reason: "Activado desde Configurar cupones" }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "No fue posible activar el módulo.");
      onDone(`Módulo de cupones activado para ${company.name}.`);
    } catch (cause) { onDone(`!${cause.message}`); } finally { setBusy(false); }
  }
  if (step.key === "empresa") return isRoot ? <Link href="/administracion/configurar-empresa" className={secondary}>Configurar empresa</Link> : null;
  if (step.key === "crm") return isRoot && company.contract ? <Link href={moduleHref(company.id)} className={secondary}>{step.state === "ok" ? "Ver contratación" : "Asociar propuesta"}</Link> : null;
  if (step.key === "contratacion") return isRoot && step.state === "ok" ? <Link href={moduleHref(company.id)} className={secondary}>Ver contratación</Link> : null;
  if (step.key === "activo") {
    if (step.state === "ok" || company.status === "NOT_STARTED") return <Link href={moduleHref(company.id)} className={secondary}>Ver módulo</Link>;
    return <button type="button" disabled={busy} onClick={() => void activate()} className={primary}>{busy ? "Activando…" : "Activar"}</button>;
  }
  if (step.key === "tiendas") return <Link href={generateHref(company.id)} className={step.state === "ok" ? secondary : primary}>Generar cupones</Link>;
  if (step.key === "cupones") return lastStore ? <div className="flex flex-wrap justify-end gap-2">
    <Link href={batchHref(lastStore.id, "imprimir")} className={secondary}>Imprimir último lote</Link>
    <Link href={batchHref(lastStore.id, "correo")} className={secondary}>Enviar por correo</Link>
    <Link href={generateHref(company.id, lastStore.id)} className={step.state === "ok" ? secondary : primary}>Repetir último ({lastStore.name})</Link>
  </div> : <Link href={generateHref(company.id)} className={primary}>Generar e imprimir</Link>;
  return null;
}

// Paso 3 + 4 en un clic: propuesta del CRM (la Aceptada primero), importe tomado de la
// propuesta y editable, inicio hoy y 12 meses; motivo automático.
function QuickContract({ company, onDone }) {
  const [crm, setCrm] = useState({ loading: true, proposals: [], message: "" });
  const [proposal, setProposal] = useState("");
  const [fee, setFee] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const response = await authenticatedFetch(`/api/crm/propuestas?companyId=${encodeURIComponent(company.id)}`, { cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (cancelled) return;
        const proposals = response.ok ? body.data?.proposals || [] : [];
        setCrm({ loading: false, proposals, message: response.ok ? body.data?.message || "" : body.error || "No fue posible consultar el CRM." });
        if (proposals[0]) { setProposal(proposals[0].number); setFee(proposals[0].monthlyValue == null ? "" : String(proposals[0].monthlyValue).replace(".", ",")); }
      } catch { if (!cancelled) setCrm({ loading: false, proposals: [], message: "No fue posible consultar el CRM." }); }
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [company.id]);
  function pick(value) {
    setProposal(value);
    const found = crm.proposals.find((item) => item.number === value);
    if (found?.monthlyValue != null) setFee(String(found.monthlyValue).replace(".", ","));
  }
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await authenticatedFetch(`/api/cupones/configurar/${encodeURIComponent(company.id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ crmProposalNumber: proposal, monthlyFeeUf: fee }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 207) throw new Error(body.details?.join(" ") || body.error || "No fue posible contratar y activar el módulo.");
      const reference = body.data?.contract?.contractReference || "";
      onDone(response.status === 207 ? `!${body.error}` : `Contratación ${reference} registrada con inicio hoy y módulo activado para ${company.name}. Ya puedes generar cupones.`);
    } catch (cause) { onDone(`!${cause.message}`); } finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="space-y-3 rounded-2xl border-2 border-teal-600 bg-teal-50/40 p-4">
    <div>
      <h3 className="font-bold text-[#041E42]">Contratar y activar en un clic</h3>
      <p className="text-sm text-slate-600">Registra la contratación (inicio hoy, 12 meses, referencia CUP automática) y activa el módulo. Para otro plazo o inicio usa el <Link href={moduleHref(company.id)} className="font-semibold underline">formulario completo</Link>.</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs font-semibold text-slate-600"><span className="mb-1 block">Propuesta CRM</span>
        <select value={proposal} disabled={crm.loading} onChange={(event) => pick(event.target.value)} className={inputClass}>
          {crm.loading ? <option value="">Consultando el CRM…</option> : null}
          {crm.proposals.map((item) => <option key={item.number} value={item.number}>{crmProposalLabel(item)}</option>)}
          <option value="">Sin propuesta en el CRM</option>
        </select>
        {crm.message ? <small className="mt-1 block font-normal text-slate-500">{crm.message}</small> : null}
      </label>
      <label className="text-xs font-semibold text-slate-600"><span className="mb-1 block">Importe mensual final (UF + IVA)</span>
        <input required inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} placeholder="Ej.: 2,5" className={inputClass}/>
        <small className="mt-1 block font-normal text-slate-500">Se toma de la propuesta del CRM; corrígelo si el módulo tiene otro valor.</small>
      </label>
    </div>
    <button type="submit" disabled={busy || crm.loading} className="inline-flex min-h-11 items-center justify-center rounded-full bg-teal-700 px-5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Guardando…" : "Contratar y activar"}</button>
  </form>;
}

function StoreDetail({ company, store }) {
  return <section className="space-y-4 rounded-3xl border bg-white p-5">
    <div>
      <p className="text-sm font-semibold text-[#3150D8]">{company.name} · tienda</p>
      <h2 className="text-xl font-bold text-[#041E42]">{store.name}</h2>
    </div>
    <div className="grid gap-3 sm:grid-cols-4">
      {[["Emitidos", store.issued], ["Entregados", store.delivered], ["Usados en POS", store.redeemed], ["Correo", store.email || "sin correo"]].map(([label, value]) => <div key={label} className="rounded-2xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 break-words font-bold text-[#041E42]">{value}</p></div>)}
    </div>
    <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">Último lote: {lastText(store.last)}</p>
    <div className="flex flex-wrap gap-2">
      <Link href={generateHref(company.id, store.id)} className={primary}>{store.last ? "Generar otro lote (como el último)" : "Generar cupones"}</Link>
      {store.last ? <Link href={batchHref(store.id, "imprimir")} className={secondary}>Imprimir último lote</Link> : null}
      {store.last ? <Link href={batchHref(store.id, "correo")} className={secondary}>Enviar por correo</Link> : null}
      <Link href="/cupones" className={secondary}>Ver registro de cupones</Link>
    </div>
  </section>;
}
