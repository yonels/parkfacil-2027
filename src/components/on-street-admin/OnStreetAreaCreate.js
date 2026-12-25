"use client";
// "Nueva área" 100% On Street (SOL-2026-11-28-001): antes, el acceso directo
// /on-street-qr/areas/nueva elegía el estacionamiento y redirigía a la
// pantalla Off Street /estacionamientos/<código>/sectores/nuevo. En el Portal
// Cliente esa ruta exige el producto OFF_STREET, así que una empresa solo On
// Street recibía «Acceso denegado». Ahora todo el flujo (elegir
// estacionamiento si falta, completar, guardar) ocurre dentro de esta misma
// pantalla, igual que OnStreetStreetCreate.js para las calles.
//
// No se duplica lógica: se reutiliza OnStreetQuickCreate (picker, vía onReady)
// y StructureEntityForm (kind="sector"), con el mismo formulario, validación y
// endpoint POST /api/estacionamientos/<código>/sectores. Ese endpoint autoriza
// por el producto real del estacionamiento (ON_STREET), no por la ruta.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { authenticatedFetch } from "@/lib/supabaseBrowser";
import AppShell from "@/components/layout/AppShell";
import OnStreetQuickCreate from "./OnStreetQuickCreate";
import StructureEntityForm from "@/components/estacionamientos/StructureEntityForm";

export default function OnStreetAreaCreate({ initialParkingId = "" }) {
  const router = useRouter();
  const [selectedParkingId, setSelectedParkingId] = useState(initialParkingId || "");
  const [options, setOptions] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await authenticatedFetch("/api/on-street-qr/locations/options", { cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (response.status === 401) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
        if (!response.ok) throw new Error(body.error || "No fue posible cargar los estacionamientos On Street.");
        if (active) setOptions(body.data);
      } catch (cause) {
        if (active) setError(cause.message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const parking = useMemo(() => (options?.parkings || []).find((p) => p.id === selectedParkingId) || null, [options, selectedParkingId]);

  // Cancelar: si llegó desde un Proyecto (?parkingId=...), vuelve al listado
  // de Áreas ya filtrado por ese Proyecto; si no, al listado general. Nunca
  // al árbol Off Street.
  const cancelHref = initialParkingId ? `/on-street-qr/areas?parkingId=${encodeURIComponent(initialParkingId)}` : "/on-street-qr/areas";

  if (loading) return <AppShell title="Nueva área" description="Cargando"><div className="rounded-3xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-600">Cargando…</div></AppShell>;
  if (error) return <AppShell title="Nueva área" description="Error"><p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p></AppShell>;

  return (
    <AppShell title="Nueva área" description="On Street">
      <div className="space-y-6">
        <nav aria-label="breadcrumb" className="flex flex-wrap items-center gap-1 text-xs font-medium text-slate-500">
          <Link href="/on-street-qr" className="hover:text-[var(--pf-color-onstreet-primary)]">On Street</Link>
          <span>/</span>
          <Link href="/on-street-qr/areas" className="hover:text-[var(--pf-color-onstreet-primary)]">Áreas</Link>
          <span>/</span>
          <span className="text-slate-700">Nueva área</span>
        </nav>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-black text-[#041E42]">Nueva área</h1>
          <button type="button" onClick={() => router.back()} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700"><ArrowLeft className="h-4 w-4" />Volver</button>
        </div>

        {!selectedParkingId ? (
          <OnStreetQuickCreate kind="area" onReady={(parkingId) => setSelectedParkingId(parkingId)} />
        ) : !parking ? (
          <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">No fue posible resolver el estacionamiento seleccionado.</p>
        ) : (
          <div className="space-y-4">
            <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              <strong className="text-slate-800">{parking.companyName || parking.operator?.tradeName}</strong> · {parking.name}
            </p>
            <StructureEntityForm
              kind="sector"
              parking={parking}
              entity={null}
              cancelHref={cancelHref}
              onSaved={(data) => router.push(`/on-street-qr/areas/${data.id}`)}
            />
          </div>
        )}
      </div>
    </AppShell>
  );
}
