"use client";

// Elegir locatario en la salida (SOL-2026-11-12-001). La lista se pide al abrir, para
// mostrar siempre los % vigentes. El operador elige; no puede escribir el %.
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { filterPosStores } from "@/lib/pos/posStoreDiscount.mjs";
import { categoryLabel, STORE_CATEGORIES } from "@/lib/storeDiscounts/storeDiscountCore.mjs";

export default function PosStorePicker({ selectedId, onSelect, onClose, onSessionExpired }) {
  const [stores, setStores] = useState(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [category, setCategory] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    fetch("/api/pos/locatarios", { headers: { "x-parkfacil-portal": "terminal" }, cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!active) return;
        if (response.status === 401) { onSessionExpired(); return; }
        if (!response.ok) { setError(payload.error || "No fue posible cargar los locatarios."); return; }
        setStores(payload.data?.stores || []);
      })
      .catch(() => { if (active) setError("Error de red al cargar los locatarios. Revisa la conexión."); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se vuelve a pedir solo al reintentar
  }, [attempt]);

  const categories = STORE_CATEGORIES.filter((item) => (stores || []).some((store) => store.category === item.value));
  const rows = filterPosStores(stores, { text, category });

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="Elegir locatario">
      <section className="flex w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-2xl" style={{ height: "calc(100vh - 1rem)", maxHeight: "44rem" }}>
        <header className="flex shrink-0 items-center justify-between bg-indigo-800 px-5 py-4 text-white">
          <h3 className="text-xl font-black">Elegir locatario</h3>
          <button type="button" onClick={onClose} className="rounded-full p-2 hover:bg-white/10" aria-label="Cerrar locatarios"><X className="h-5 w-5" /></button>
        </header>
        <div className="shrink-0 space-y-3 border-b border-slate-200 p-4">
          <input value={text} onChange={(event) => setText(event.target.value)} placeholder="Buscar tienda o restaurante" aria-label="Buscar locatario" autoComplete="off" spellCheck={false} className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-base font-semibold text-slate-900" />
          {categories.length > 1 ? (
            <div className="flex flex-wrap gap-2">
              {[{ value: "", label: "Todos" }, ...categories].map((item) => (
                <button key={item.value} type="button" aria-pressed={category === item.value} onClick={() => setCategory(item.value)} className={`rounded-full border px-4 py-2 text-sm font-bold ${category === item.value ? "border-indigo-800 bg-indigo-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{item.label}</button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
          {error ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">
              {error} <button type="button" onClick={() => { setError(""); setAttempt((value) => value + 1); }} className="font-black underline">REINTENTAR</button>
            </div>
          ) : !stores ? <p className="p-4 text-center text-sm font-semibold text-slate-600">Cargando locatarios…</p> : null}
          {rows.map((store) => (
            <button key={store.id} type="button" onClick={() => onSelect(store)} aria-current={store.id === selectedId} className={`flex min-h-16 w-full items-center justify-between rounded-2xl border px-4 py-3 text-left ${store.id === selectedId ? "border-indigo-700 bg-indigo-50" : "border-slate-200 bg-white"}`}>
              <span className="min-w-0 pr-3">
                <span className="block break-words text-base font-black text-slate-900">{store.name}</span>
                <span className="block text-xs font-semibold text-slate-600">{categoryLabel(store.category)}{store.id === selectedId ? " · Elegido" : ""}</span>
              </span>
              <span className={`shrink-0 whitespace-nowrap text-xl font-black ${store.percent ? "text-emerald-700" : "text-slate-500"}`}>{store.percent} %</span>
            </button>
          ))}
          {stores && !rows.length && !error ? <p className="p-4 text-center text-sm font-semibold text-slate-600">{stores.length ? "Ningún locatario coincide con la búsqueda." : "No hay locatarios con descuento vigente en este estacionamiento."}</p> : null}
        </div>
      </section>
    </div>
  );
}
