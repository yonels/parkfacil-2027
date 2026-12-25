"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { paymentMethodDisplay } from "@/lib/paymentCardType.mjs";
import { ArrowLeft } from "lucide-react";
import OffStreetSpreadsheet from "@/components/reports/OffStreetSpreadsheet";
import AppShell from "@/components/layout/AppShell";
import { OPERATIONAL_TIME_ZONE } from "@/lib/dataEntry.mjs";
import { STORE_REPORT_VIEWS } from "@/lib/storeDiscounts/storeDiscountReportsCore.mjs";
import { couponsVisible } from "@/lib/cupones/couponsAvailability.mjs";

// Columnas en pesos (con total en la planilla).
const MONEY_KEYS = ["amount", "cashAmount", "cardAmount", "creditAmount", "debitAmount", "unclassifiedCardAmount", "grossAmount", "declaredCashAmount", "cashDifference", "revenueAmount", "subtotalAmount", "discountAmount", "couponDiscountAmount", "storeDiscountAmount"];
const PERCENT_KEYS = ["storePercent", "storeRate"];
const COUNT_KEYS = ["storeExits", "paidExits"];
const percentText = (value) => value == null ? "—" : `${String(value).replace(".", ",")} %`;

function money(value) {
  return new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(value || 0);
}
function number(value) {
  return new Intl.NumberFormat("es-CL").format(value || 0);
}
function paymentMethodLabel(method) {
  return paymentMethodDisplay(method);
}
function statusLabel(status) {
  const labels = { OPEN: "Abierto", PAID: "Pagado", CANCELLED: "Anulado", PROGRAMMED: "Programado", CLOSING: "En cierre", CLOSED: "Cerrado" };
  return labels[status] || status || "—";
}

const TABS = [
  { id: "recaudacion", label: "Recaudación" },
  { id: "movimientos", label: "Entradas y salidas" },
  { id: "estacionados", label: "Vehículos estacionados" },
  { id: "cierres", label: "Cierres de caja" },
  { id: "turnos", label: "Operadores y turnos" },
  { id: "ocupacion", label: "Ocupación" },
  // Zonas de calle y tramos (SOL-2026-10-23-001).
  { id: "calles", label: "Calles y tramos" },
  // SOL-2026-11-12-001: detalle y resúmenes por locatario y por operador.
  { id: "locatarios", label: "Descuentos por locatario" },
  // Cupones (SOL-2026-10-19-002): oculta donde los cupones están apagados (producción).
  ...(couponsVisible() ? [{ id: "cupones", label: "Cupones" }] : []),
];
const TAB_IDS = new Set(TABS.map((t) => t.id));
const STREET_VIEWS = [
  { id: "occupancy", label: "Ocupación actual por tramo" },
  { id: "movements", label: "Movimientos por ubicación" },
  { id: "summary", label: "Resumen agrupado" },
  { id: "outOfAssignment", label: "Ingresos fuera de asignación" },
];
const STREET_GROUPS = [["zone", "Zona"], ["street", "Calle"], ["segment", "Tramo"], ["operator", "Operador"]];

// Reutiliza la constante central en vez de repetir el literal (defecto real
// detectado en la validación Fase 5, §18).
function todayIsoSantiago() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: OPERATIONAL_TIME_ZONE }).format(new Date());
}
function monthStartIsoSantiago() {
  return `${todayIsoSantiago().slice(0, 7)}-01`;
}
// "2026-10" -> "octubre de 2026" (encabezado de Recaudación, SOL-2026-12-24-005).
function monthLabel(month) {
  const [year, monthNumber] = String(month || "").split("-").map(Number);
  if (!year || !monthNumber) return "";
  return new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, monthNumber - 1, 15)));
}

export default function ReportesOffStreetPage() {
  return (
    <Suspense fallback={<div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-slate-500">Cargando reportes…</div>}>
      <ReportesOffStreetContent />
    </Suspense>
  );
}

function ReportesOffStreetContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get("tab");
  const tab = TAB_IDS.has(rawTab) ? rawTab : "recaudacion";

  const [company, setCompany] = useState(searchParams.get("companyId") || "");
  const [parking, setParking] = useState(searchParams.get("parkingId") || "");
  const [from, setFrom] = useState(searchParams.get("dateFrom") || monthStartIsoSantiago());
  const [to, setTo] = useState(searchParams.get("dateTo") || todayIsoSantiago());
  const [operatorId, setOperatorId] = useState("");
  const [status, setStatus] = useState(searchParams.get("status") || "");
  const [method, setMethod] = useState(searchParams.get("paymentMethod") || "");
  const [query, setQuery] = useState("");

  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);

  const [parkings, setParkings] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [operators, setOperators] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actorId, setActorId] = useState("");
  const [selected, setSelected] = useState(null);
  // Total recaudado del mes de «Fecha hasta» (calculado en el servidor).
  const [monthTotal, setMonthTotal] = useState(null);
  const totalMonth = /^\d{4}-\d{2}-\d{2}$/.test(to) ? to.slice(0, 7) : "";
  const [movement, setMovement] = useState(searchParams.get("movement") || "entries");
  const [streetView, setStreetView] = useState(searchParams.get("view") || "occupancy");
  const [streetGroup, setStreetGroup] = useState(searchParams.get("groupBy") || "segment");
  const [storeView, setStoreView] = useState("detail");
  const streetNoDates = tab === "calles" && streetView === "occupancy";
  const currentShifts = tab === "turnos" && searchParams.get("current") === "true";

  function setTab(nextTab) {
    setSelected(null);
    setStatus(""); // el filtro "Estado" no es comparable entre pestañas (movimientos vs turnos)
    const params = new URLSearchParams(searchParams.toString());
    for (const key of ["status", "current", "differences", "movement"]) params.delete(key);
    params.set("tab", nextTab);
    router.push(`/reportes-off-street?${params.toString()}`);
  }

  // Opciones de Empresa/Estacionamiento/Operador reales: reutiliza
  // /api/recaudacion (Fase 2, ya scoped Off Street) y /api/usuarios (mismo
  // mecanismo reutilizado por /recaudacion, Fase 2) -- nunca hardcodeadas.
  useEffect(() => {
    let cancelled = false;
    async function loadOptions() {
      try {
        const [recaudacionRes, usuariosRes] = await Promise.all([
          fetch("/api/recaudacion?pageSize=1"),
          fetch("/api/usuarios"),
        ]);
        const recaudacionPayload = await recaudacionRes.json().catch(() => null);
        const usuariosPayload = await usuariosRes.json().catch(() => null);
        if (cancelled) return;
        if (recaudacionRes.ok) {
          setParkings(Array.isArray(recaudacionPayload?.data?.parkings) ? recaudacionPayload.data.parkings : []);
          setCompanies(Array.isArray(recaudacionPayload?.data?.companies) ? recaudacionPayload.data.companies : []);
        }
        if (usuariosRes.ok) {
          const list = Array.isArray(usuariosPayload?.data) ? usuariosPayload.data : [];
          setOperators(list.filter((user) => user.perfilPrincipal === "operator"));
        }
      } catch {
        // Opciones de filtro: si fallan, no bloquean el resto de la pantalla.
      }
    }
    void loadOptions();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setRows([]);
      setTotal(0);
      setError("");
      try {
        const params = new URLSearchParams();
        if (company) params.set("companyId", company);
        if (parking) params.set("parkingId", parking);
        if (!["ocupacion", "estacionados"].includes(tab) && !currentShifts && !streetNoDates) { params.set("dateFrom", from); params.set("dateTo", to); }
        params.set("all", "true");
        if (currentShifts) params.set("current", "true");

        let url;
        if (tab === "recaudacion") { if (method) params.set("paymentMethod", method); if (operatorId) params.set("operatorId", operatorId); if (query) params.set("query", query); url = `/api/recaudacion?${params.toString()}`; }
        else if (tab === "cierres") { if (operatorId) params.set("operatorId", operatorId); url = `/api/recaudacion/cierres?${params.toString()}`; }
        else if (tab === "movimientos") { params.set("type", "movements"); params.set("movement", movement); if (status) params.set("status", status); if (operatorId) params.set("operatorId", operatorId); if (query) params.set("query", query); url = `/api/reportes-off-street?${params.toString()}`; }
        else if (tab === "estacionados") { params.set("type", "parked"); if (query) params.set("query", query); url = `/api/reportes-off-street?${params.toString()}`; }
        else if (tab === "calles") { params.set("type", "streets"); params.set("view", streetView); if (streetView === "summary") params.set("groupBy", streetGroup); if (operatorId && streetView !== "occupancy") params.set("operatorId", operatorId); url = `/api/reportes-off-street?${params.toString()}`; }
        else if (tab === "locatarios") { params.set("type", "storeDiscounts"); params.set("view", storeView); if (operatorId) params.set("operatorId", operatorId); url = `/api/reportes-off-street?${params.toString()}`; }
        else if (tab === "cupones") { params.set("type", "coupons"); url = `/api/reportes-off-street?${params.toString()}`; }
        else if (tab === "turnos") { params.set("type", "shifts"); if (status) params.set("status", status); if (operatorId) params.set("operatorId", operatorId); url = `/api/reportes-off-street?${params.toString()}`; }
        else { params.set("type", "occupancy"); url = `/api/reportes-off-street?${params.toString()}`; }

        const response = await fetch(url);
        const payload = await response.json().catch(() => null);
        if (cancelled) return;
        if (!response.ok) {
          setRows([]); setTotal(0);
          setError(payload?.error || "No fue posible consultar el reporte.");
          return;
        }
        const resultRows = Array.isArray(payload?.data?.rows) ? payload.data.rows : [];
        const visibleRows = tab === "cierres" && searchParams.get("differences") === "true" ? resultRows.filter((row) => Number(row.cashDifference) !== 0) : resultRows;
        setRows(visibleRows);
        setActorId(payload?.data?.actor?.id || "");
        setTotal(visibleRows.length);



      } catch {
        if (!cancelled) { setRows([]); setTotal(0); setError("No fue posible conectar con el servidor."); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [tab, company, parking, from, to, operatorId, status, method, query, movement, currentShifts, searchParams, streetView, streetGroup, streetNoDates, storeView]);

  useEffect(() => {
    if (tab !== "recaudacion") return undefined;
    let cancelled = false;
    async function loadMonthTotal() {
      setMonthTotal(null);
      try {
        const params = new URLSearchParams();
        if (company) params.set("companyId", company);
        if (parking) params.set("parkingId", parking);
        if (totalMonth) params.set("month", totalMonth);
        const response = await fetch(`/api/recaudacion/total-mes?${params.toString()}`);
        const payload = await response.json().catch(() => null);
        if (cancelled) return;
        setMonthTotal(response.ok && payload?.data ? payload.data : { error: payload?.error || "No disponible" });
      } catch {
        if (!cancelled) setMonthTotal({ error: "No disponible" });
      }
    }
    void loadMonthTotal();
    return () => { cancelled = true; };
  }, [tab, company, parking, totalMonth]);

  const parkingOptions = useMemo(() => (company ? parkings.filter((p) => p.companyId === company) : parkings), [company, parkings]);
  const operatorOptions = useMemo(() => operators.filter((user) => {
    if (company && user.empresaId !== company) return false;
    if (parking && !(user.estacionamientos || []).includes(parking)) return false;
    return true;
  }), [operators, company, parking]);

  const columns = useMemo(() => {
    if (tab === "recaudacion") return [["date", "Fecha"], ["time", "Hora"], ["ticket", "Ticket"], ["plate", "Patente"], ["companyName", "Empresa"], ["parkingName", "Estacionamiento"], ["operator", "Operador"], ["shiftLabel", "Turno"], ["paymentMethod", "Medio de pago"], ["couponCode", "Cupón"], ["storeDiscount", "Locatario"], ["discountAmount", "Descuento"], ["amount", "Monto"]];
    if (tab === "movimientos") return [["ticket", "Ticket"], ["plate", "Patente"], ["companyName", "Empresa"], ["parkingName", "Estacionamiento"], ["entryDate", "Fecha ingreso"], ["entryTime", "Hora ingreso"], ["exitDate", "Fecha salida"], ["exitTime", "Hora salida"], ["entryOperator", "Operador ingreso"], ["exitOperator", "Operador salida"], ["status", "Estado"], ["minutes", "Permanencia (min)"]];
    if (tab === "estacionados") return [["ticket", "Ticket"], ["plate", "Patente"], ["companyName", "Empresa"], ["parkingName", "Estacionamiento"], ["entryDate", "Fecha ingreso"], ["entryTime", "Hora ingreso"], ["elapsedMinutes", "Tiempo transcurrido (min)"], ["entryOperator", "Operador de ingreso"], ["origin", "Origen"]];
    if (tab === "cierres") return [["folio", "Folio"], ["companyName", "Empresa"], ["parkingName", "Estacionamiento"], ["operator", "Operador"], ["shiftDate", "Turno"], ["openedAt", "Inicio"], ["closedAt", "Cierre"], ["confirmedPaymentsCount", "Pagos confirmados"], ["cashAmount", "Efectivo"], ["creditAmount", "Crédito"], ["debitAmount", "Débito"], ["unclassifiedCardAmount", "Tarjeta sin clasificar"], ["grossAmount", "Total"], ["declaredCashAmount", "Efectivo declarado"], ["cashDifference", "Diferencia"], ["differenceObservation", "Observación"], ["couponCount", "Cupones canjeados"], ["couponDiscountAmount", "Descuento cupones"], ["storeDiscountCount", "Salidas con locatario"], ["storeDiscountAmount", "Descuento locatarios"], ["pendingVehiclesCount", "Vehículos pendientes"]];
    if (tab === "locatarios" && storeView === "store") return [["storeName", "Locatario"], ["storeCategory", "Tipo"], ["companyName", "Empresa"], ["parkingName", "Estacionamiento"], ["percentApplied", "% aplicado"], ["storeExits", "Salidas con locatario"], ["subtotalAmount", "Subtotal"], ["discountAmount", "Descuento"], ["amount", "Total pagado"]];
    if (tab === "locatarios" && storeView === "operator") return [["operator", "Operador"], ["companyName", "Empresa"], ["parkingName", "Estacionamiento"], ["paidExits", "Salidas pagadas"], ["storeExits", "Salidas con locatario"], ["storeRate", "% de sus salidas"], ["subtotalAmount", "Subtotal con locatario"], ["discountAmount", "Descuento"], ["topStore", "Locatario más usado"]];
    if (tab === "locatarios") return [["date", "Fecha"], ["time", "Hora"], ["ticket", "Ticket"], ["plate", "Patente"], ["companyName", "Empresa"], ["parkingName", "Estacionamiento"], ["operator", "Operador"], ["storeName", "Locatario"], ["storeCategory", "Tipo"], ["storePercent", "% aplicado"], ["subtotalAmount", "Subtotal"], ["discountAmount", "Descuento"], ["amount", "Total pagado"], ["paymentMethod", "Medio de pago"]];
    if (tab === "cupones") return [["date", "Fecha"], ["time", "Hora"], ["ticket", "Ticket"], ["plate", "Patente"], ["companyName", "Empresa"], ["parkingName", "Estacionamiento"], ["operator", "Operador"], ["couponCode", "Cupón"], ["campaign", "Campaña"], ["merchant", "Tienda"], ["benefit", "Beneficio"], ["subtotalAmount", "Subtotal"], ["discountAmount", "Descuento"], ["amount", "Total pagado"], ["paymentMethod", "Medio de pago"]];
    if (tab === "turnos") return [["operator", "Operador"], ["companyName", "Empresa"], ["parkingName", "Estacionamiento"], ["shiftDate", "Turno"], ["openedDate", "Inicio"], ["closedDate", "Cierre"], ["status", "Estado"], ["entryCount", "Operaciones"], ["revenueAmount", "Recaudación del turno"]];
    if (tab === "calles" && streetView === "occupancy") return [["parkingName", "Estacionamiento"], ["zone", "Zona"], ["street", "Calle"], ["segment", "Tramo"], ["range", "Numeración"], ["capacity", "Capacidad"], ["insideCount", "Vehículos dentro"], ["available", "Disponibles"], ["occupancyPercentage", "% Ocupación"]];
    if (tab === "calles" && streetView === "summary") return [["group", STREET_GROUPS.find(([id]) => id === streetGroup)?.[1] || "Grupo"], ["entries", "Ingresos"], ["paidExits", "Salidas pagadas"], ["insideCount", "Vehículos dentro"], ["revenueAmount", "Recaudación"], ["outOfAssignmentCount", "Fuera de asignación"]];
    if (tab === "calles") return [["ticket", "Ticket"], ["plate", "Patente"], ["parkingName", "Estacionamiento"], ["zone", "Zona"], ["street", "Calle"], ["segment", "Tramo"], ["streetNumber", "Número"], ["entryOperator", "Operador ingreso"], ["entryDate", "Fecha ingreso"], ["entryTime", "Hora ingreso"], ["exitDate", "Fecha salida"], ["exitTime", "Hora salida"], ["status", "Estado"], ["paymentMethod", "Medio de pago"], ["amount", "Monto"], ["outOfAssignment", "Fuera de asignación"]];
    return [["parkingName", "Estacionamiento"], ["companyName", "Empresa"], ["capacity", "Capacidad"], ["insideCount", "Vehículos dentro"], ["available", "Disponibles"], ["occupancyPercentage", "% Ocupación"]];
  }, [tab, streetView, streetGroup, storeView]);

  function cellValue(row, key) {
    if (MONEY_KEYS.includes(key)) return money(row[key]);
    if (PERCENT_KEYS.includes(key)) return percentText(row[key]);
    if (key === "paymentMethod") return paymentMethodLabel(row.paymentMethod);
    if (key === "status") return statusLabel(row.status);
    if (key === "capacity" || key === "insideCount" || key === "available") return row[key] == null ? "No informada" : number(row[key]);
    if (key === "occupancyPercentage") return row[key] == null ? "—" : `${row[key]}%`;
    if (key === "openedDate") return row.openedDate ? `${row.openedDate} ${row.openedTime}` : "—";
    if (key === "closedDate") return row.closedDate ? `${row.closedDate} ${row.closedTime}` : "Sin cierre";
    return row[key] ?? "—";
  }


  const gridColumns = useMemo(() => columns.map(([key, label]) => ({
    key, label,
    value: (row) => key === "openedDate" ? `${row.openedDate || ""} ${row.openedTime || ""}` : key === "closedDate" ? row.closedDate ? `${row.closedDate} ${row.closedTime || ""}` : "Sin cierre" : key === "paymentMethod" ? paymentMethodLabel(row[key]) : key === "status" ? statusLabel(row[key]) : row[key],
    format: (value) => MONEY_KEYS.includes(key) ? (value == null ? "—" : money(value)) : PERCENT_KEYS.includes(key) ? percentText(value) : String(value ?? "—"),
    total: MONEY_KEYS.includes(key) || COUNT_KEYS.includes(key),
    groupable: ["operator", "entryOperator", "exitOperator", "parkingName", "companyName", "date", "entryDate", "exitDate", "paymentMethod", "status", "shiftDate", "zone", "street", "segment", "outOfAssignment", "storeName", "storeCategory"].includes(key),
  })), [columns]);
  const parkingLabel = parkings.find((item) => item.id === parking || item.code === parking)?.name || (parking ? "Estacionamiento seleccionado" : "Todos los estacionamientos autorizados");
  // Cada vista de «Calles y tramos» tiene sus propias columnas: orden, ancho y filtros
  // de la planilla se guardan por vista.
  const reportKey = tab === "calles" ? `calles-${streetView}${streetView === "summary" ? `-${streetGroup}` : ""}` : tab === "locatarios" ? `locatarios-${storeView}` : tab;
  const reportContext = `${total} registros · ${parkingLabel} · ${["ocupacion", "estacionados"].includes(tab) || currentShifts || streetNoDates ? "Estado actual" : `${from} al ${to}`} · ${tab === "movimientos" ? movement === "exits" ? "Fecha de salida" : "Fecha de ingreso" : ["recaudacion", "locatarios"].includes(tab) ? "Fecha del pago" : ""} · America/Santiago`;

  return (
    <AppShell title="Reportes Off Street" description="Reportes reales de operación, recaudación, cierres y ocupación">
      <div className="space-y-5">
        <header className="flex flex-col gap-4 rounded-3xl border border-[#5271E8] bg-[#3150D8] p-6 text-white shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-cyan-200">Off Street</p>
            <h1 className="mt-2 text-3xl font-semibold">Reportes</h1>
            <p className="mt-2 text-sm text-slate-300">Datos reales, exclusivamente estacionamientos Off Street.</p>
          </div>
          <div className="flex flex-col gap-3 sm:items-end">
            {tab === "recaudacion" ? (
              <div className="rounded-2xl border border-white/20 bg-white/10 px-5 py-3 sm:text-right" aria-live="polite">
                <p className="text-xs font-semibold uppercase tracking-wide text-cyan-200">Total recaudado en {monthLabel(monthTotal?.month || totalMonth) || "el mes"}</p>
                <p className="mt-1 text-3xl font-semibold" data-testid="recaudacion-total-mes">{monthTotal == null ? "Calculando…" : monthTotal.error ? "No disponible" : money(monthTotal.totalAmount)}</p>
                <p className="mt-1 text-xs text-slate-300">{monthTotal && !monthTotal.error ? `${number(monthTotal.count)} pagos · ${parkingLabel}` : parkingLabel}</p>
              </div>
            ) : null}
            <Link href={`/dashboard-off-street?${new URLSearchParams({ companyId: company, parkingId: parking, period: "custom", dateFrom: from, dateTo: to })}`} className="inline-flex w-fit items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/20"><ArrowLeft className="h-4 w-4" />Volver al resumen</Link>
          </div>
        </header>

        <div className="flex flex-wrap gap-2 rounded-3xl border border-slate-200 bg-white p-2 shadow-sm">
          {TABS.map((item) => (
            <button key={item.id} type="button" onClick={() => setTab(item.id)} className={`rounded-2xl px-4 py-2 text-sm font-semibold transition ${tab === item.id ? "bg-[#3150D8] text-white" : "text-slate-600 hover:bg-slate-100"}`}>{item.label}</button>
          ))}
        </div>

        <section className="grid gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 xl:grid-cols-4">
          {companies.length > 1 && (
            <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Empresa</span><select value={company} onChange={(e) => { setCompany(e.target.value); setParking(""); setOperatorId(""); }} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#3150D8]"><option value="">Todas</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          )}
          <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Estacionamiento</span><select value={parking} onChange={(e) => { setParking(e.target.value); setOperatorId(""); }} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#3150D8]"><option value="">Todos</option>{parkingOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          {tab === "calles" && (<>
            <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Vista</span><select value={streetView} onChange={(e) => setStreetView(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">{STREET_VIEWS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            {streetView === "summary" ? <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Agrupar por</span><select value={streetGroup} onChange={(e) => setStreetGroup(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">{STREET_GROUPS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label> : null}
          </>)}
          {tab === "locatarios" && (
            <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Vista</span><select value={storeView} onChange={(e) => { setSelected(null); setStoreView(e.target.value); }} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">{STORE_REPORT_VIEWS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
          )}
          {!["ocupacion", "estacionados"].includes(tab) && !currentShifts && !streetNoDates && (<>
            <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Fecha desde</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#3150D8]" /></label>
            <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Fecha hasta</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#3150D8]" /></label>
          </>)}
          {(tab === "recaudacion" || tab === "cierres" || tab === "turnos" || tab === "locatarios" || (tab === "calles" && streetView !== "occupancy")) && operatorOptions.length > 0 && (
            <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Operador</span><select value={operatorId} onChange={(e) => setOperatorId(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#3150D8]"><option value="">Todos</option>{operatorOptions.map((u) => <option key={u.id} value={u.id}>{u.nombreCompleto}</option>)}</select></label>
          )}
          {tab === "recaudacion" && (
            <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Medio de pago</span><select value={method} onChange={(e) => setMethod(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#3150D8]"><option value="">Todos</option><option value="CASH">Efectivo</option><option value="CREDIT">Crédito</option><option value="DEBIT">Débito</option><option value="CARD_UNCLASSIFIED">Tarjeta sin clasificar</option><option value="CARD">Todas las tarjetas</option></select></label>
          )}
          {(tab === "movimientos") && (
            <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Estado</span><select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#3150D8]"><option value="">Todos</option><option value="OPEN">Abierto</option><option value="PAID">Pagado</option><option value="CANCELLED">Anulado</option></select></label>
          )}
          {tab === "turnos" && !currentShifts && (
            <label className="text-xs font-semibold text-slate-600"><span className="mb-1.5 block">Estado del turno</span><select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-[#3150D8]"><option value="">Todos</option><option value="PROGRAMMED">Programado</option><option value="OPEN">Abierto</option><option value="CLOSING">En cierre</option><option value="CLOSED">Cerrado</option><option value="CANCELLED">Anulado</option></select></label>
          )}
          {(tab === "recaudacion" || tab === "movimientos" || tab === "estacionados") && (
            <label className="text-xs font-semibold text-slate-600 sm:col-span-2"><span className="mb-1.5 block">Buscar (patente, ticket{tab === "recaudacion" ? " o código de pago" : ""})</span><input value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#3150D8]" /></label>
          )}
        </section>

        {tab === "movimientos" ? <label className="block text-sm">Filtrar fechas por <select value={movement} onChange={(event) => setMovement(event.target.value)} className="ml-2 rounded-xl border border-slate-200 bg-white px-3 py-2"><option value="entries">Ingreso</option><option value="exits">Salida</option></select></label> : null}
        {error ? <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p> : null}

        <OffStreetSpreadsheet key={reportKey} rows={rows} columns={gridColumns} storageKey={`parkfacil:offstreet:${actorId || "pending"}:${reportKey}`} title={tab === "locatarios" ? `Descuentos por locatario - ${STORE_REPORT_VIEWS.find((item) => item.id === storeView)?.label}` : TABS.find((item) => item.id === tab)?.label || "Reporte"} context={reportContext} loading={loading} disabled={Boolean(error)} onOpen={(row) => setSelected(row)} />
        {selected ? <section role="dialog" aria-modal="true" aria-label="Detalle del registro" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"><div className="max-h-[85vh] w-full max-w-3xl overflow-auto rounded-2xl bg-white p-6"><div className="flex items-center justify-between"><h2 className="text-xl font-semibold">Detalle del registro</h2><button type="button" className="rounded border px-3 py-2" onClick={() => setSelected(null)}>Cerrar</button></div><dl className="mt-4 grid gap-4 sm:grid-cols-2">{columns.map(([key, label]) => <div key={key}><dt className="text-xs text-slate-500">{label}</dt><dd className="font-semibold">{cellValue(selected, key)}</dd></div>)}</dl>{["movimientos", "estacionados", "recaudacion", "locatarios"].includes(tab) && selected.id ? <Link className="mt-5 inline-block text-[#3150D8] underline" href={`/operacion/${selected.id}`}>Abrir ficha del ticket</Link> : null}</div></section> : null}
      </div>
    </AppShell>
  );
}
