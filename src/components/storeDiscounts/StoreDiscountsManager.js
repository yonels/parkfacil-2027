"use client";

// Off Street → Descuentos por locatario (SOL-2026-11-12-001, etapa 1): activación por
// estacionamiento y % de cada locatario. Root activa y consulta; no edita locatarios.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { LoaderCircle, Plus, RefreshCw } from "lucide-react";
import { authenticatedFetch } from "@/lib/supabaseBrowser";
import { categoryLabel, chileToday, filterStores, formatIsoDate, STORE_CATEGORIES, STORE_NAME_MAX, STORE_STATUS, storeCounts, storeStatus, validateStoreInput } from "@/lib/storeDiscounts/storeDiscountCore.mjs";

const input = "mt-1 w-full rounded-xl border bg-white px-3 py-2 text-sm text-[#041E42] focus:border-[#3150D8] focus:outline-none";
const STATUS_CLASS = { current: "bg-emerald-100 text-emerald-800", expired: "bg-amber-100 text-amber-900", inactive: "bg-slate-200 text-slate-600" };
const noFilters = { text: "", category: "", status: "" };

function when(value) {
  return value ? new Date(value).toLocaleString("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "";
}

async function api(path, method = "GET", body) {
  const response = await authenticatedFetch(path, { method, cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || "No fue posible completar la operación."), { fields: payload.fields || {} });
  return payload.data;
}

function Switch({ checked, disabled, label, onChange }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange}
      className={`relative h-7 w-12 flex-none rounded-full transition disabled:cursor-not-allowed disabled:opacity-50 ${checked ? "bg-emerald-600" : "bg-slate-400"}`}>
      <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${checked ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

function Field({ label, error, hint, children }) {
  return (
    <label className="block text-sm font-semibold text-slate-600">{label}{children}
      {error ? <span role="alert" className="mt-1 block text-xs font-semibold text-red-700">{error}</span> : hint ? <span className="mt-1 block text-xs font-normal text-slate-500">{hint}</span> : null}
    </label>
  );
}

export default function StoreDiscountsManager() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [chosenParking, setChosenParking] = useState("");
  const [filters, setFilters] = useState(noFilters);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    try {
      const next = await api(`/api/descuentos-locatario${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ""}`);
      setData(next);
      setLoadError("");
    } catch (error) {
      setLoadError(error.message);
    }
  }, [companyId]);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);

  const parkings = useMemo(() => data?.parkings || [], [data]);
  const parking = parkings.find((item) => item.id === chosenParking) || parkings[0] || null;
  const rows = useMemo(() => filterStores(data?.stores, { parkingId: parking?.id, ...filters }), [data, parking, filters]);
  const counts = storeCounts(data?.stores, parking?.id);
  const readOnly = data?.readOnly === true;

  async function run(key, work, success) {
    setBusy(key);
    setNotice(null);
    try {
      const result = await work();
      setNotice({ tone: "ok", text: success(result) });
      await load();
      return true;
    } catch (error) {
      setErrors(error.fields || {});
      setNotice({ tone: "error", text: error.message });
      return false;
    } finally {
      setBusy("");
    }
  }

  function toggleParking(item) {
    if (item.enabled && !window.confirm(`¿Desactivar Descuentos por locatario en ${item.name}? La lista se conserva.`)) return;
    void run(`parking-${item.id}`, () => api("/api/descuentos-locatario/estacionamientos", "POST", { parkingId: item.id, enabled: !item.enabled }),
      (result) => `Descuentos por locatario ${result.enabled ? "activado" : "desactivado"} en ${item.name}.`);
  }

  function toggleStore(store) {
    void run(`store-${store.id}`, () => api(`/api/descuentos-locatario/${store.id}`, "PATCH", { active: !store.active }),
      (result) => `${result.name} quedó ${result.active ? "activo" : "inactivo"}.${storeStatus(result) === "expired" ? " Está vencido: modifica su fecha de expiración para que vuelva a regir." : ""}`);
  }

  function openForm(store = null) {
    setErrors({});
    setNotice(null);
    setForm(store
      ? { id: store.id, title: store.name, name: store.name, category: store.category, discountPercent: String(store.discountPercent), expiresOn: store.expiresOn, previousExpiresOn: store.expiresOn, createdAt: store.createdAt, expectedUpdatedAt: store.updatedAt }
      : { id: null, name: "", category: "STORE", discountPercent: "", expiresOn: "" });
  }

  async function save(event) {
    event.preventDefault();
    const checked = validateStoreInput(form, { previousExpiresOn: form.previousExpiresOn });
    setErrors(checked.errors);
    if (!checked.ok) return;
    const body = { ...checked.row, ...(form.id ? { expectedUpdatedAt: form.expectedUpdatedAt } : { parkingId: parking.id }) };
    const saved = await run("form", () => api(form.id ? `/api/descuentos-locatario/${form.id}` : "/api/descuentos-locatario", form.id ? "PATCH" : "POST", body),
      (result) => `${result.name}: ${result.discountPercent} % de descuento guardado, vigente hasta el ${formatIsoDate(result.expiresOn)}.`);
    if (saved) setForm(null);
  }

  const setField = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const setFilter = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value }));

  if (!data) {
    return loadError
      ? <div role="alert" className="rounded-3xl border border-red-200 bg-red-50 p-8 text-center text-sm font-semibold text-red-700">{loadError} <button type="button" onClick={() => void load()} className="underline">Reintentar</button></div>
      : <p className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">Cargando descuentos por locatario…</p>;
  }

  return (
    <div className="space-y-6">
      {readOnly ? (
        <section className="rounded-3xl border border-blue-200 bg-[#F5F9FF] p-6 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-[#3150D8]">Modo supervisión</p>
          <p className="mt-1 text-sm text-slate-600">Puedes activar o desactivar el módulo en cada estacionamiento. Los locatarios los gestiona el administrador de la empresa.</p>
          <div className="mt-4 max-w-md">
            <Field label="Empresa">
              <select className={`${input} border-slate-300`} value={data.companyId || ""} onChange={(event) => { setData(null); setNotice(null); setFilters(noFilters); setChosenParking(""); setCompanyId(event.target.value); }}>
                {data.companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
            </Field>
          </div>
        </section>
      ) : null}

      {loadError ? <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{loadError}</p> : null}

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-[#041E42]">Activación por estacionamiento</h2>
          <Link href={`/reportes-off-street?tab=locatarios${readOnly && data.companyId ? `&companyId=${encodeURIComponent(data.companyId)}` : ""}`} className="text-sm font-semibold text-[#3150D8] underline">Ver descuentos aplicados</Link>
        </div>
        <p className="mt-1 text-sm text-slate-600">Sin costo. Puede activarlo el administrador de la empresa o ParkFacil Root. Al desactivarlo, la lista se conserva.</p>
        {parkings.length ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {parkings.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 px-4 py-3">
                <div className="min-w-0">
                  <p className="break-words font-semibold text-[#041E42]">{item.name}</p>
                  <p className="text-xs font-semibold text-slate-500">{item.code} · {item.enabled ? "Activado" : "Desactivado"}</p>
                  {item.updatedAt ? <p className="mt-0.5 break-words text-xs text-slate-500">Último cambio: {item.updatedByEmail} · {when(item.updatedAt)}</p> : null}
                </div>
                <Switch checked={item.enabled} disabled={Boolean(busy)} label={`Descuentos por locatario en ${item.name}`} onChange={() => toggleParking(item)} />
              </div>
            ))}
          </div>
        ) : <p className="mt-4 text-sm text-slate-500">La empresa no tiene estacionamientos Off Street activos.</p>}
      </section>

      {notice ? <p role={notice.tone === "error" ? "alert" : "status"} className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${notice.tone === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>{notice.text}</p> : null}

      {parking ? (
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-[#041E42]">Locatarios</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => void load()} aria-label="Actualizar" className="inline-flex min-h-10 items-center rounded-full border border-slate-200 px-3 text-slate-600 hover:text-[#3150D8]"><RefreshCw className="h-4 w-4" aria-hidden="true" /></button>
              {readOnly ? null : <button type="button" onClick={() => openForm()} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#3150D8] px-4 text-sm font-semibold text-white hover:bg-[#1E5EFF]"><Plus className="h-4 w-4" aria-hidden="true" /> Nuevo locatario</button>}
            </div>
          </div>
          <div className="mt-4 max-w-md">
            <Field label="Estacionamiento">
              <select className={`${input} border-slate-300`} value={parking.id} onChange={(event) => { setChosenParking(event.target.value); setForm(null); setNotice(null); }}>
                {parkings.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.code}</option>)}
              </select>
            </Field>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[["Vigentes", counts.current], ["Vencidos", counts.expired], ["Inactivos", counts.inactive], ["Total", counts.total]].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-slate-200 bg-[#F5F9FF] px-4 py-3"><p className="text-2xl font-bold text-[#041E42]">{value}</p><p className="text-xs font-semibold text-slate-500">{label}</p></div>
            ))}
          </div>

          {form && !readOnly ? (
            <form onSubmit={save} noValidate className="mt-5 grid items-start gap-4 rounded-2xl border border-blue-200 bg-blue-50/60 p-5 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_1fr]">
              <h3 className="text-base font-bold text-[#041E42] sm:col-span-full">{form.id ? `Modificar ${form.title}` : "Nuevo locatario"}</h3>
              <Field label="Nombre" error={errors.name} hint="Como lo verá el operador en el POS.">
                <input autoFocus className={`${input} ${errors.name ? "border-red-400" : "border-slate-300"}`} maxLength={STORE_NAME_MAX} autoComplete="off" value={form.name} onChange={setField("name")} />
              </Field>
              <Field label="Tipo" error={errors.category}>
                <select className={`${input} border-slate-300`} value={form.category} onChange={setField("category")}>
                  {STORE_CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}
                </select>
              </Field>
              <Field label="Descuento (%)" error={errors.discountPercent} hint="Número entero de 0 a 100.">
                <input className={`${input} ${errors.discountPercent ? "border-red-400" : "border-slate-300"}`} inputMode="numeric" maxLength={4} autoComplete="off" value={form.discountPercent} onChange={setField("discountPercent")} />
              </Field>
              <Field label="Fecha de expiración" error={errors.expiresOn} hint="Rige hasta el final de ese día.">
                <input type="date" required min={chileToday()} className={`${input} ${errors.expiresOn ? "border-red-400" : "border-slate-300"}`} value={form.expiresOn} onChange={setField("expiresOn")} />
              </Field>
              <p className="text-xs text-slate-600 sm:col-span-full">Fecha de creación: {form.id ? when(form.createdAt) : "se registra automáticamente al guardar"}.</p>
              <div className="flex gap-3 sm:col-span-full">
                <button type="submit" disabled={Boolean(busy)} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#3150D8] px-5 text-sm font-bold text-white disabled:opacity-50">{busy === "form" ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}Guardar</button>
                <button type="button" onClick={() => setForm(null)} className="min-h-10 rounded-full border border-slate-300 bg-white px-5 text-sm font-semibold">Cancelar</button>
              </div>
            </form>
          ) : null}

          {counts.total ? (
            <>
              <div className="mt-5 grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
                <Field label="Buscar locatario"><input className={`${input} border-slate-300`} value={filters.text} placeholder="Ej.: café, óptica" autoComplete="off" onChange={setFilter("text")} /></Field>
                <Field label="Tipo"><select className={`${input} border-slate-300`} value={filters.category} onChange={setFilter("category")}><option value="">Todos</option>{STORE_CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}</select></Field>
                <Field label="Estado"><select className={`${input} border-slate-300`} value={filters.status} onChange={setFilter("status")}><option value="">Todos</option><option value="current">Vigentes</option><option value="expired">Vencidos</option><option value="inactive">Inactivos</option></select></Field>
              </div>
              <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead className="bg-[#3150D8] text-white"><tr><th className="px-3 py-3">Locatario</th><th className="px-3 py-3">Tipo</th><th className="px-3 py-3 text-right">Descuento</th><th className="px-3 py-3">Creación</th><th className="px-3 py-3">Expiración</th><th className="px-3 py-3">Estado</th><th className="px-3 py-3">Último cambio</th>{readOnly ? null : <th className="px-3 py-3">Acción</th>}</tr></thead>
                  <tbody>
                    {rows.map((store) => (
                      <tr key={store.id} className="border-t border-slate-200">
                        <td className="px-3 py-3 font-bold text-[#041E42]">{store.name}</td>
                        <td className="px-3 py-3">{categoryLabel(store.category)}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-right text-base font-bold tabular-nums">{store.discountPercent} %</td>
                        <td className="whitespace-nowrap px-3 py-3 tabular-nums">{when(store.createdAt)}</td>
                        <td className="whitespace-nowrap px-3 py-3 font-semibold tabular-nums">{formatIsoDate(store.expiresOn)}</td>
                        <td className="px-3 py-3"><span className="flex items-center gap-2">
                          {readOnly ? null : <Switch checked={store.active} disabled={Boolean(busy)} label={`${store.name} activo`} onChange={() => toggleStore(store)} />}
                          <span className={`rounded-full px-3 py-1 text-xs font-bold ${STATUS_CLASS[storeStatus(store)]}`}>{STORE_STATUS[storeStatus(store)]}</span>
                        </span></td>
                        <td className="px-3 py-3 text-xs text-slate-600">{when(store.updatedAt)}<br />{store.updatedByEmail}</td>
                        {readOnly ? null : <td className="px-3 py-3"><button type="button" onClick={() => openForm(store)} aria-label={`Modificar ${store.name}`} className="min-h-9 rounded-full border border-[#BFD2FF] bg-white px-4 text-sm font-semibold text-[#3150D8]">Modificar</button></td>}
                      </tr>
                    ))}
                    {!rows.length ? <tr><td colSpan={readOnly ? 7 : 8} className="p-8 text-center text-slate-500">No hay locatarios que coincidan con la búsqueda.</td></tr> : null}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-sm text-slate-500">{rows.length} de {counts.total} locatarios</p>
            </>
          ) : <p className="mt-5 rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">{readOnly ? "Este estacionamiento aún no tiene locatarios." : "Aún no hay locatarios en este estacionamiento. Agrega el primero con «Nuevo locatario»."}</p>}
        </section>
      ) : null}
    </div>
  );
}
