"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { Eye, Mail, Plus, Power, Printer, RotateCcw, Search, Trash2, X } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import PageHeader from "@/components/ui/PageHeader";
import { authenticatedFetch } from "@/lib/supabaseBrowser";
import CouponsSummary from "@/components/cupones/CouponsSummary";
import { generateShortCouponCode } from "@/lib/cupones/couponCode.mjs";
import { couponBenefitLabel as benefitLabel, couponPrintDocument, printHtmlInFrame } from "@/lib/cupones/couponPrint.mjs";
import { COUPON_PAGE_MODES, couponDeletable, couponDeleteErrorMessage, removeDeletedCoupon } from "@/lib/cupones/couponDelete.mjs";
import { COUPON_MODULE_STATUS, COUPON_MODULE_STATUS_LABELS } from "@/lib/cupones/couponModuleCore.mjs";
import { clampQuantity, DEFAULT_QUICK, defaultCampaignName, findMerchantByName, lastBatchCoupons, lastBatchForMerchant, normalizeStoreName, QUICK_AMOUNTS, QUICK_PERCENTAGES, QUICK_QUANTITIES, quickBenefitError, quickBenefitText, VALIDITY_PRESETS, validityRange } from "@/lib/cupones/couponQuickCreate.mjs";

// Formulario simplificado (SOL-2026-12-18-002): tienda (se registra sola), descuento en
// pesos o %, cantidad y vigencia por botones. Inicio inmediato, estado Activo, código automático.
const quickFormFrom = (storeName = "", companyId = "", last = null, contactEmail = "") => {
  const base = last || DEFAULT_QUICK;
  const presetValues = base.benefitType === "PERCENTAGE" ? QUICK_PERCENTAGES : QUICK_AMOUNTS;
  const knownValue = presetValues.includes(Number(base.value));
  const knownQuantity = QUICK_QUANTITIES.includes(Number(base.quantity));
  return { storeName, companyId, contactEmail, benefitType: base.benefitType, valueChoice: knownValue ? Number(base.value) : "other", otherValue: knownValue ? "" : String(base.value), quantityChoice: knownQuantity ? Number(base.quantity) : "other", otherQuantity: knownQuantity ? "" : String(base.quantity), validity: base.validity, campaign: storeName ? defaultCampaignName(storeName) : "" };
};
const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 outline-none focus:border-[#3150D8]";
const dateTime = (value) => value ? new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "—";
const dateOnly = (value) => new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeZone: "America/Santiago" }).format(new Date(value));
// Código de 4 caracteres (SOL-2026-10-19-002); el servidor lo valida y lo cambia si ya existe.
const generateCouponCode = () => generateShortCouponCode((max) => crypto.getRandomValues(new Uint32Array(1))[0] % max);

// mode (SOL-2026-10-20-002): "listado" (/cupones), "crear" (/cupones/crear, abre el
// formulario una vez) o "eliminar" (/cupones/eliminar, única pantalla con la acción).
// Cada ruta monta su propia instancia: no se arrastran estados entre ellas.
const PAGE_TEXT = Object.freeze({
  [COUPON_PAGE_MODES.LIST]: { title: "Cupones", description: "Crea, visualiza, imprime y envía cupones QR con expiración y canje único." },
  [COUPON_PAGE_MODES.CREATE]: { title: "Crear cupones", description: "Escribe la tienda, elige el descuento, la cantidad y la vigencia. Las tiendas nuevas se registran solas." },
  [COUPON_PAGE_MODES.DELETE]: { title: "Eliminar cupones", description: "Solo se eliminan cupones sin utilizar. Los utilizados se conservan en el historial y en los reportes." },
});

export default function CouponsClient({ mode = COUPON_PAGE_MODES.LIST }) {
  const pageText = PAGE_TEXT[mode] || PAGE_TEXT[COUPON_PAGE_MODES.LIST];
  const deleteMode = mode === COUPON_PAGE_MODES.DELETE;
  const [coupons, setCoupons] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  // Candado síncrono: dos toques antes de volver a dibujar envían una sola eliminación.
  const deleteLockRef = useRef(false);
  const createOpenedRef = useRef(false);
  const deepLinkRef = useRef(false);
  const [merchants, setMerchants] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [selectedBatch, setSelectedBatch] = useState([]);
  // Lote a enviar por correo cuando la tienda no tiene correo registrado.
  const [emailBatch, setEmailBatch] = useState(null);
  const [recipient, setRecipient] = useState("");
  const [form, setForm] = useState(() => quickFormFrom());
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  // Módulo de la empresa (SOL-2026-10-19-002, etapa C). null = Root (sin restricción en pantalla).
  const [moduleView, setModuleView] = useState(null);
  const [printing, setPrinting] = useState(false);

  async function loadCoupons() {
    setBusy(true);
    try {
      const [couponResponse, merchantResponse, companyResponse] = await Promise.all([authenticatedFetch("/api/cupones", { cache: "no-store" }), authenticatedFetch("/api/cupones/comercios", { cache: "no-store" }), authenticatedFetch("/api/empresas", { cache: "no-store" })]);
      const [couponBody, merchantBody, companyBody] = await Promise.all([couponResponse.json(), merchantResponse.json(), companyResponse.json()]);
      if (!couponResponse.ok) throw new Error(couponBody.error || "No fue posible cargar los cupones.");
      if (!merchantResponse.ok) throw new Error(merchantBody.error || "No fue posible cargar las tiendas.");
      setCoupons(couponBody.data || []); setCanManage(couponBody.canManage === true); setModuleView(couponBody.module || null); setMerchants(merchantBody.data || []); setCompanies(companyResponse.ok ? companyBody.data || [] : []);
      setLoaded(true);
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }
  useEffect(() => { const timer = window.setTimeout(() => void loadCoupons(), 0); return () => window.clearTimeout(timer); }, []);

  // Crear cupones: el formulario se abre una sola vez al cargar (si el módulo permite
  // crear); cerrarlo no lo vuelve a abrir.
  useEffect(() => {
    if (mode !== COUPON_PAGE_MODES.CREATE || !loaded || !canManage || createOpenedRef.current) return;
    if (moduleView && !moduleView.active) return;
    createOpenedRef.current = true;
    const timer = window.setTimeout(() => { setForm(quickFormFrom()); setOpen(true); }, 0);
    return () => window.clearTimeout(timer);
  }, [mode, loaded, canManage, moduleView]);

  // Desde «Configurar cupones» (SOL-2026-12-18-002): ?generar=1&empresa=<id>&tienda=<id>
  // abre «Generar cupones» con la empresa (Root) o la tienda y su último lote.
  useEffect(() => {
    if (!loaded || !canManage || deepLinkRef.current) return;
    const params = new URLSearchParams(window.location.search);
    // ?lote=<tienda>&accion=imprimir|correo: último lote listo para imprimir o enviar de nuevo.
    if (params.get("lote")) {
      deepLinkRef.current = true;
      const merchant = merchants.find((item) => item.id === params.get("lote")) || null;
      const batch = merchant ? lastBatchCoupons(coupons, merchant.id) : [];
      const action = params.get("accion");
      window.history.replaceState(null, "", window.location.pathname);
      window.setTimeout(() => {
        if (!batch.length) { setMessage("La tienda no tiene cupones vigentes en su último lote para imprimir o enviar."); return; }
        setMessage("");
        if (action === "correo") { setRecipient(merchant.contactEmail || ""); setEmailBatch(batch); return; }
        setSelectedBatch(batch); setSelected(batch[0]);
      }, 0);
      return;
    }
    if (params.get("generar") !== "1") return;
    deepLinkRef.current = true;
    const merchant = merchants.find((item) => item.id === params.get("tienda")) || null;
    const companyId = params.get("empresa") || "";
    window.history.replaceState(null, "", window.location.pathname);
    window.setTimeout(() => {
      setMessage("");
      setForm(merchant ? quickFormFrom(merchant.name, merchant.companyId, lastBatchForMerchant(coupons, merchant.id)) : quickFormFrom("", companyId));
      setOpen(true);
    }, 0);
  }, [loaded, canManage, merchants, coupons]);

  async function confirmDeleteCoupon() {
    const coupon = deleteTarget;
    if (!coupon || deleteLockRef.current) return;
    deleteLockRef.current = true;
    setDeleting(true); setMessage("");
    try {
      let response;
      try {
        response = await authenticatedFetch("/api/cupones", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: coupon.id }) });
      } catch {
        throw new Error(couponDeleteErrorMessage(null, { network: true }));
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(couponDeleteErrorMessage(body));
      const next = removeDeletedCoupon({ coupons, selectedBatch, selected, emailCoupon: null }, coupon.id);
      setCoupons(next.coupons); setSelectedBatch(next.selectedBatch); setSelected(next.selected); setEmailBatch((current) => current ? current.filter((item) => item.id !== coupon.id) : current);
      setMessage(`Cupón ${coupon.code} eliminado correctamente.`);
    } catch (error) { setMessage(error.message); }
    finally { deleteLockRef.current = false; setDeleting(false); setDeleteTarget(null); }
  }

  const isRoot = loaded && moduleView === null;

  // Tienda escrita: la registrada con ese nombre o, si no existe, se registra sola.
  async function resolveMerchant(values) {
    const name = normalizeStoreName(values.storeName);
    if (!name) throw new Error("Escribe o elige la tienda.");
    if (isRoot && !values.companyId) throw new Error("Selecciona la empresa.");
    const found = findMerchantByName(merchants, name, isRoot ? values.companyId : null);
    if (found) return { merchant: found, created: false };
    const response = await authenticatedFetch("/api/cupones/comercios", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, contactEmail: values.contactEmail, companyId: values.companyId }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "No fue posible registrar la tienda.");
    setMerchants((current) => current.some((item) => item.id === body.data.id) ? current : [...current, body.data].sort((a, b) => a.name.localeCompare(b.name)));
    return { merchant: body.data, created: body.existing !== true };
  }

  // Genera el lote y lo imprime (mode "print") o lo envía en un correo a la tienda ("mail").
  async function generateBatch(values, mode) {
    if (busy) return;
    const benefitValue = values.valueChoice === "other" ? Number(String(values.otherValue).replace(",", ".")) : Number(values.valueChoice);
    const benefitError = quickBenefitError(values.benefitType, benefitValue);
    if (benefitError) { setMessage(benefitError); return; }
    const quantity = clampQuantity(values.quantityChoice === "other" ? values.otherQuantity : values.quantityChoice);
    setBusy(true); setMessage("");
    try {
      const { merchant, created } = await resolveMerchant(values);
      const { validFrom, expiresAt } = validityRange(values.validity);
      const name = String(values.campaign || "").trim() || defaultCampaignName(merchant.name);
      const response = await authenticatedFetch("/api/cupones", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: generateCouponCode(), name, merchantId: merchant.id, redeemingMerchantId: merchant.id, benefitType: values.benefitType, value: benefitValue, validFrom, expiresAt, status: "ACTIVE" }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "No fue posible crear los cupones.");
      let batch = [body.data];
      if (quantity > 1) {
        const batchResponse = await authenticatedFetch("/api/cupones/lote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceId: body.data.id, quantity }) });
        const batchBody = await batchResponse.json();
        if (!batchResponse.ok) throw new Error(batchBody.error || "El primer cupón fue creado, pero no fue posible completar el lote.");
        batch = batchBody.data;
      }
      setCoupons((current) => [...batch, ...current]); setOpen(false);
      const storeNote = created ? ` La tienda ${merchant.name} quedó registrada automáticamente.` : "";
      setMessage(`${batch.length} ${batch.length === 1 ? "cupón" : "cupones"} creado${batch.length === 1 ? "" : "s"} correctamente para ${merchant.name}.${storeNote}`);
      setBusy(false);
      if (mode === "mail") {
        const to = String(values.contactEmail || merchant.contactEmail || "").trim();
        if (to) await sendBatchByEmail(batch, to, storeNote);
        else { setRecipient(""); setEmailBatch(batch); }
      } else {
        const opened = await printCoupon(batch[0], batch);
        if (!opened) { setSelectedBatch(batch); setSelected(batch[0]); setMessage(`${batch.length} ${batch.length === 1 ? "cupón" : "cupones"} creado${batch.length === 1 ? "" : "s"} correctamente para ${merchant.name}.${storeNote} No se abrió el diálogo de impresión: usa «Imprimir» en la vista previa.`); }
      }
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }

  function openQuickForm(merchant = null) {
    setMessage("");
    if (!merchant) { setForm(quickFormFrom()); setOpen(true); return; }
    setForm(quickFormFrom(merchant.name, merchant.companyId, lastBatchForMerchant(coupons, merchant.id)));
    setOpen(true);
  }

  // «Repetir último»: mismo descuento, cantidad y vigencia del último lote de la tienda.
  function repeatLast(merchant) {
    const last = lastBatchForMerchant(coupons, merchant.id);
    if (!last) return;
    void generateBatch(quickFormFrom(merchant.name, merchant.companyId, last), "print");
  }

  function hideDeliveredCoupons(ids, method) {
    const deliveredAt = new Date().toISOString();
    setCoupons((current) => current.map((coupon) => ids.includes(coupon.id) ? { ...coupon, deliveredAt, deliveryMethod: method } : coupon));
    setSelected(null);
    setSelectedBatch([]);
  }

  async function printCoupon(coupon, couponsToPrint = [coupon]) {
    if (printing) return false;
    setPrinting(true);
    try {
      const batch = couponsToPrint.length ? couponsToPrint : [coupon];
      const qrImages = await Promise.all(batch.map((item) => QRCode.toDataURL(item.qrPayload, { width: 420, margin: 2, errorCorrectionLevel: "M", color: { dark: "#041E42", light: "#FFFFFF" } })));
      // Misma pestaña (SOL-2026-10-19-001): sin ventana emergente que quede escondida
      // y congele la pantalla. Se marca entregado solo si el diálogo se abrió.
      const { opened } = await printHtmlInFrame(document, couponPrintDocument(batch, qrImages, dateTime));
      if (!opened) { setMessage("No fue posible abrir el diálogo de impresión. Los cupones siguen pendientes de entrega; intenta nuevamente."); return false; }
      const ids = batch.map((item) => item.id);
      const deliveryResponse = await authenticatedFetch("/api/cupones", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, method: "PRINT" }) });
      if (deliveryResponse.ok) hideDeliveredCoupons(ids, "PRINT");
      else setMessage("Se abrió la impresión, pero no fue posible registrar la entrega de los cupones.");
      return true;
    } catch {
      setMessage("No fue posible preparar la impresión de los cupones.");
      return false;
    } finally {
      setPrinting(false);
    }
  }

  // Lote completo en un solo correo (SOL-2026-12-18-002).
  async function sendBatchByEmail(batch, to, note = "") {
    setSending(true);
    try {
      const response = await authenticatedFetch("/api/cupones/enviar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ destinatario: to, couponIds: batch.map((item) => item.id) }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.message || "No fue posible enviar los cupones.");
      const ids = batch.map((item) => item.id);
      const deliveredAt = new Date().toISOString();
      setCoupons((current) => current.map((coupon) => ids.includes(coupon.id) ? { ...coupon, deliveredAt, deliveryMethod: "EMAIL" } : coupon));
      setMessage(`${body.message}${note}`); setEmailBatch(null); setSelected(null); setSelectedBatch([]); setRecipient("");
      return true;
    } catch (error) { setMessage(`${error.message} Los cupones quedaron creados y pendientes de entrega.`); return false; } finally { setSending(false); }
  }
  async function sendByEmail(event) {
    event.preventDefault();
    if (emailBatch?.length) await sendBatchByEmail(emailBatch, recipient);
  }

  const readOnly = Boolean(moduleView && !moduleView.active);
  const visible = useMemo(() => coupons.filter((coupon) => `${coupon.code} ${coupon.name}`.toLowerCase().includes(query.toLowerCase())), [coupons, query]);
  const merchantStats = useMemo(() => merchants.map((merchant) => { const issued = coupons.filter((coupon) => coupon.merchantId === merchant.id); return { ...merchant, issued: issued.length, redeemed: issued.filter((coupon) => coupon.status === "REDEEMED").length, last: lastBatchForMerchant(coupons, merchant.id) }; }), [merchants, coupons]);
  return <AppShell title={pageText.title} description="Cupones QR de un solo uso para descuentos en POS">
    <div className="space-y-6">
      {moduleView ? <p className={`rounded-2xl p-3 text-sm font-semibold ${moduleView.active ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>{moduleView.active ? `Módulo de cupones activo${moduleView.endsAt ? ` hasta ${dateOnly(moduleView.endsAt)}` : ""}.` : `Módulo de cupones: ${moduleView.label}. Solo lectura: no se pueden registrar tiendas, crear, imprimir, enviar ni canjear cupones. Contacta a ParkFacil para reactivarlo.`}</p> : null}
      <PageHeader title={pageText.title} description={pageText.description} actions={readOnly || deleteMode ? [] : [<button key="create" type="button" disabled={busy} onClick={() => openQuickForm()} className="inline-flex items-center gap-2 rounded-full border border-white bg-white px-4 py-2 text-sm font-semibold text-[#3150D8] disabled:opacity-50"><Plus className="h-4 w-4"/>Generar cupones</button>]}/>
      {message ? <p className={`rounded-2xl p-3 text-sm font-semibold ${message.includes("correctamente") ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{message}</p> : null}
      <label className="flex items-center gap-2 rounded-2xl border bg-white px-4 py-3"><Search className="h-4 w-4 text-[#3150D8]"/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por código o nombre" className="w-full outline-none"/></label>
      {!deleteMode && merchantStats.length ? <section><div className="mb-3"><h2 className="text-lg font-bold text-[#041E42]">Tiendas</h2><p className="text-sm text-slate-500">Cada tienda recuerda su último lote. Las tiendas nuevas se registran solas al generar cupones.</p></div><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{merchantStats.map((merchant) => <div key={merchant.id} className="flex flex-col rounded-2xl border bg-white p-4">{isRoot ? <p className="text-xs font-bold uppercase tracking-wider text-[#3150D8]">{merchant.companyName}</p> : null}<h3 className="mt-1 font-bold">{merchant.name}</h3><div className="mt-2 flex gap-5 text-sm"><span>Emitidos: <strong>{merchant.issued}</strong></span><span>Utilizados: <strong>{merchant.redeemed}</strong></span></div><p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">Último lote: {merchant.last ? `${merchant.last.quantity} × ${quickBenefitText(merchant.last.benefitType, merchant.last.value)}, ${VALIDITY_PRESETS.find((preset) => preset.id === merchant.last.validity)?.label.toLowerCase()}` : "sin lotes en pesos o %"}</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={readOnly || busy} onClick={() => openQuickForm(merchant)} className="disabled:opacity-50 inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-[#3150D8] px-3 py-2 text-sm font-semibold text-white"><Plus className="h-4 w-4"/>Generar cupones</button><button type="button" disabled={readOnly || busy || printing || !merchant.last} onClick={() => repeatLast(merchant)} title={merchant.last ? "Genera e imprime otro lote igual al último" : "La tienda no tiene un lote anterior en pesos o %"} className="disabled:opacity-50 inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-[#BFD2FF] px-3 py-2 text-sm font-semibold text-[#3150D8]"><RotateCcw className="h-4 w-4"/>Repetir último</button></div></div>)}</div></section> : null}
      {busy && !coupons.length ? <p className="rounded-3xl border bg-white p-8 text-center text-slate-500">Cargando cupones...</p> : null}
      <CouponsSummary refreshKey={coupons.length}/><section className="overflow-hidden rounded-3xl border bg-white shadow-sm"><div className="border-b px-5 py-4"><h2 className="text-lg font-bold text-[#041E42]">Registro de cupones</h2><p className="mt-1 text-sm text-slate-500">Registro administrativo tipo planilla. El QR no se muestra en pantalla.</p></div><div className="overflow-x-auto"><table className="min-w-full whitespace-nowrap text-left text-sm"><thead className="bg-[#041E42] text-white"><tr><th className="px-3 py-3">Código</th><th className="px-3 py-3">Generado por</th><th className="px-3 py-3">Para</th><th className="px-3 py-3">Campaña</th><th className="px-3 py-3">Beneficio</th><th className="px-3 py-3">Inicio</th><th className="px-3 py-3">Expiración</th><th className="px-3 py-3">Entrega</th><th className="px-3 py-3">Estado</th><th className="px-3 py-3">Utilización</th><th className="px-3 py-3">Acciones</th></tr></thead><tbody>{visible.map((coupon) => <tr key={`record-${coupon.id}`} className="border-t hover:bg-slate-50"><td className="px-3 py-3 font-mono font-bold text-[#3150D8]">{coupon.code}</td><td className="px-3 py-3">{coupon.companyName || coupon.companyId}</td><td className="px-3 py-3 font-semibold">{coupon.redeemingMerchantName || coupon.merchantName || "—"}</td><td className="px-3 py-3">{coupon.name}</td><td className="px-3 py-3">{benefitLabel(coupon)}</td><td className="px-3 py-3">{dateTime(coupon.validFrom)}</td><td className="px-3 py-3">{dateTime(coupon.expiresAt)}</td><td className="px-3 py-3">{coupon.deliveredAt ? `${coupon.deliveryMethod === "EMAIL" ? "Correo" : "Impresión"} · ${dateTime(coupon.deliveredAt)}` : "Pendiente"}</td><td className="px-3 py-3">{statusLabel(coupon.status)}</td><td className="px-3 py-3">{coupon.redeemedAt ? dateTime(coupon.redeemedAt) : "Sin utilizar"}</td><td className="px-3 py-3">{deleteMode ? <DeleteCell coupon={coupon} canDelete={canManage && !readOnly} busy={deleting} onDelete={() => { setMessage(""); setDeleteTarget(coupon); }}/> : <ActionButton onClick={() => { setSelectedBatch([coupon]); setSelected(coupon); }} icon={Eye} label="Ver"/>}</td></tr>)}{!visible.length ? <tr><td colSpan="11" className="px-4 py-8 text-center text-slate-500">No existen cupones para la búsqueda actual.</td></tr> : null}</tbody></table></div></section>
    </div>
    {open ? <QuickCouponModal form={form} setForm={setForm} merchants={merchantStats} companies={companies} isRoot={isRoot} busy={busy || printing || sending} onClose={() => setOpen(false)} onGenerate={(mode) => void generateBatch(form, mode)}/> : null}
    {selected ? <Modal onClose={() => setSelected(null)}><ModalTitle title={`Vista previa · ${selected.name}`} onClose={() => setSelected(null)}/><div className="text-center"><div className="mt-3 space-y-1 text-sm text-slate-600"><p><strong>Generado por:</strong> {selected.companyName}</p><p><strong>Para:</strong> {selected.redeemingMerchantName || selected.merchantName}</p></div><p className="text-2xl font-black tracking-widest">{selected.code}</p><p className="mt-2 text-xl font-bold text-[#3150D8]">{benefitLabel(selected)}</p><p className="mt-3 text-sm">Expira: <strong>{dateTime(selected.expiresAt)}</strong></p><p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">El QR se incorpora únicamente al documento de impresión o al correo enviado.</p><div className="mt-6 flex flex-wrap justify-center gap-2">{!readOnly ? <><ActionButton onClick={() => printCoupon(selected, selectedBatch)} icon={Printer} label={printing ? "Preparando..." : `${selected.deliveredAt ? "Imprimir de nuevo" : "Imprimir"}${selectedBatch.length > 1 ? ` los ${selectedBatch.length}` : ""}`} disabled={printing} primary/><ActionButton onClick={() => { const batch = selectedBatch.length ? selectedBatch : [selected]; const merchant = merchants.find((item) => item.id === (selected.redeemingMerchantId || selected.merchantId)); setRecipient(merchant?.contactEmail || ""); setEmailBatch(batch); }} icon={Mail} label={selectedBatch.length > 1 ? `Enviar los ${selectedBatch.length} por correo` : "Enviar por correo"}/></> : null}</div></div></Modal> : null}
    {deleteTarget ? <Modal onClose={() => { if (!deleting) setDeleteTarget(null); }}><ModalTitle title="Eliminar cupón" onClose={() => { if (!deleting) setDeleteTarget(null); }}/><div className="mt-4 space-y-2 text-sm text-slate-700"><p className="text-2xl font-black tracking-widest text-[#041E42]">{deleteTarget.code}</p><p><strong>Campaña:</strong> {deleteTarget.name}</p><p><strong>Para:</strong> {deleteTarget.redeemingMerchantName || deleteTarget.merchantName || "—"}</p><p><strong>Beneficio:</strong> {benefitLabel(deleteTarget)}</p><p><strong>Estado:</strong> {statusLabel(deleteTarget.status)} · {deleteTarget.deliveredAt ? `entregado por ${deleteTarget.deliveryMethod === "EMAIL" ? "correo" : "impresión"}` : "sin entregar"}</p><p className="rounded-xl bg-red-50 p-3 font-semibold text-red-700">El cupón se elimina definitivamente y su QR deja de ser válido. Esta acción no se puede deshacer.</p></div><div className="mt-6 flex justify-end gap-3"><button type="button" disabled={deleting} onClick={() => setDeleteTarget(null)} className="rounded-full border px-4 py-2 text-sm font-semibold disabled:opacity-50">Cancelar</button><button type="button" disabled={deleting} onClick={() => void confirmDeleteCoupon()} className="inline-flex items-center gap-2 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Trash2 className="h-4 w-4"/>{deleting ? "Eliminando..." : "Eliminar definitivamente"}</button></div></Modal> : null}
    {emailBatch ? <Modal onClose={() => setEmailBatch(null)}><form onSubmit={sendByEmail}><ModalTitle title={emailBatch.length > 1 ? `Enviar ${emailBatch.length} cupones en un correo` : "Enviar cupón por correo"} onClose={() => setEmailBatch(null)}/><div className="mt-5"><Field label="Correo de la tienda"><input required type="email" autoFocus value={recipient} onChange={(event) => setRecipient(event.target.value)} className={inputClass} placeholder="tienda@correo.cl"/></Field><p className="mt-2 text-xs text-slate-500">Todos los cupones del lote van en un solo correo, cada uno con su QR.</p></div><Actions onCancel={() => setEmailBatch(null)} busy={sending} label="Enviar por correo"/></form></Modal> : null}
  </AppShell>;
}

function Modal({ children }) { return <div className="fixed inset-0 z-50 overflow-y-auto bg-[#041E42]/60 p-4"><div className="mx-auto my-8 max-w-2xl rounded-3xl bg-white p-6 shadow-2xl">{children}</div></div>; }
function ModalTitle({ title, onClose }) { return <div className="flex items-center justify-between"><h2 className="text-xl font-bold">{title}</h2><button type="button" onClick={onClose} aria-label="Cerrar"><X/></button></div>; }
function Field({ label, children }) { return <label className="text-sm font-semibold text-slate-600"><span className="mb-1.5 block">{label}</span>{children}</label>; }
// Ventana «Generar cupones» (SOL-2026-12-18-002): 4 elecciones y dos salidas.
function QuickCouponModal({ form, setForm, merchants, companies, isRoot, busy, onClose, onGenerate }) {
  // Root: estado del módulo de la empresa elegida (null = cargando o sin empresa).
  const [moduleStatus, setModuleStatus] = useState(null);
  const moduleInactive = isRoot && Boolean(form.companyId) && moduleStatus !== null && moduleStatus !== COUPON_MODULE_STATUS.ACTIVE;
  const storeName = normalizeStoreName(form.storeName);
  const scoped = isRoot ? merchants.filter((merchant) => merchant.companyId === form.companyId) : merchants;
  const existing = storeName ? findMerchantByName(scoped, storeName) : null;
  const isNew = Boolean(storeName) && !existing;
  const values = form.benefitType === "PERCENTAGE" ? QUICK_PERCENTAGES : QUICK_AMOUNTS;
  const benefitValue = form.valueChoice === "other" ? Number(String(form.otherValue).replace(",", ".")) : Number(form.valueChoice);
  const quantity = clampQuantity(form.quantityChoice === "other" ? form.otherQuantity : form.quantityChoice);
  const benefitError = quickBenefitError(form.benefitType, benefitValue);
  const missing = isRoot && !form.companyId ? "Selecciona la empresa." : isRoot && moduleStatus === null ? "Revisando el módulo de cupones de la empresa…" : moduleInactive ? "El módulo de cupones no está activo para esta empresa. Actívalo para generar cupones." : !storeName ? "Escribe o elige la tienda." : benefitError;
  const expires = new Date(validityRange(form.validity).expiresAt);
  const summary = missing || `${quantity} ${quantity === 1 ? "cupón" : "cupones"} · ${quickBenefitText(form.benefitType, benefitValue)} · vence el ${expires.toLocaleDateString("es-CL")}`;
  const mailTo = existing?.contactEmail || form.contactEmail;
  const setStore = (value) => {
    const found = findMerchantByName(scoped, value);
    const last = found ? lastBatchFromForm(found) : null;
    setForm((current) => ({ ...(last ? quickFormFrom(value, current.companyId, last) : current), storeName: value, companyId: current.companyId, contactEmail: current.contactEmail, campaign: normalizeStoreName(value) ? defaultCampaignName(found?.name || value) : "" }));
  };
  // merchants llega con `last` (último lote) calculado por la pantalla.
  function lastBatchFromForm(merchant) { return merchant.last || null; }
  return <Modal onClose={onClose}><form onSubmit={(event) => { event.preventDefault(); if (!missing) onGenerate("print"); }}>
    <ModalTitle title="Generar cupones" onClose={onClose}/>
    <div className="mt-5 space-y-5">
      {isRoot ? <Field label="Empresa"><select required value={form.companyId} onChange={(event) => setForm({ ...form, companyId: event.target.value })} className={inputClass}><option value="">Seleccionar empresa</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.nombreFantasia || company.razonSocial}</option>)}</select></Field> : null}
      {isRoot && form.companyId ? <CouponModuleControl companyId={form.companyId} onStatus={setModuleStatus}/> : null}
      <div>
        <label htmlFor="quick-store" className="mb-1.5 block text-sm font-bold text-slate-700">1 · Tienda</label>
        <div className="flex flex-wrap items-center gap-3"><input id="quick-store" list="quick-store-list" required autoFocus={!form.storeName} value={form.storeName} onChange={(event) => setStore(event.target.value)} placeholder="Escribe o elige una tienda" className={`${inputClass} max-w-sm`}/><datalist id="quick-store-list">{scoped.map((merchant) => <option key={merchant.id} value={merchant.name}/>)}</datalist>{storeName ? <span className={`rounded-full px-3 py-1 text-xs font-semibold ${isNew ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>{isNew ? "Tienda nueva: se registra sola" : "Tienda registrada"}</span> : null}</div>
        {isNew || (existing && !existing.contactEmail) ? <div className="mt-3"><label htmlFor="quick-mail" className="mb-1.5 block text-sm font-semibold text-slate-600">Correo de la tienda (opcional, para enviarle los cupones)</label><input id="quick-mail" type="email" value={form.contactEmail} onChange={(event) => setForm({ ...form, contactEmail: event.target.value })} placeholder="tienda@correo.cl" className={`${inputClass} max-w-sm`}/></div> : null}
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-bold text-slate-700">2 · Descuento sobre el total a cobrar</legend>
        <div className="flex flex-wrap gap-2">{[["FIXED_AMOUNT", "En pesos ($)"], ["PERCENTAGE", "% del total"]].map(([type, label]) => <Chip key={type} square active={form.benefitType === type} onClick={() => setForm({ ...form, benefitType: type, valueChoice: type === "PERCENTAGE" ? 10 : 1000, otherValue: "" })}>{label}</Chip>)}</div>
        <div className="mt-2 flex flex-wrap items-center gap-2">{values.map((value) => <Chip key={value} active={form.valueChoice === value} onClick={() => setForm({ ...form, valueChoice: value })}>{form.benefitType === "PERCENTAGE" ? `${value} %` : `$${value.toLocaleString("es-CL")}`}</Chip>)}<Chip active={form.valueChoice === "other"} onClick={() => setForm({ ...form, valueChoice: "other" })}>Otro</Chip>{form.valueChoice === "other" ? <input aria-label={form.benefitType === "PERCENTAGE" ? "Porcentaje (1 a 100)" : "Monto en pesos"} type="number" min="1" max={form.benefitType === "PERCENTAGE" ? "100" : undefined} step={form.benefitType === "PERCENTAGE" ? "0.01" : "1"} value={form.otherValue} onChange={(event) => setForm({ ...form, otherValue: event.target.value })} placeholder={form.benefitType === "PERCENTAGE" ? "%" : "$"} className={`${inputClass} w-32`}/> : null}</div>
        <p className="mt-2 text-xs text-slate-500">{form.benefitType === "PERCENTAGE" ? "Se descuenta ese porcentaje del total a cobrar al pagar en el POS." : "Se descuenta ese monto del total a cobrar; si el total es menor, el estacionamiento queda en $0."}</p>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-bold text-slate-700">3 · Cantidad</legend>
        <div className="flex flex-wrap items-center gap-2">{QUICK_QUANTITIES.map((value) => <Chip key={value} active={form.quantityChoice === value} onClick={() => setForm({ ...form, quantityChoice: value })}>{value}</Chip>)}<Chip active={form.quantityChoice === "other"} onClick={() => setForm({ ...form, quantityChoice: "other" })}>Otra</Chip>{form.quantityChoice === "other" ? <input aria-label="Cantidad de cupones (1 a 100)" type="number" min="1" max="100" step="1" value={form.otherQuantity} onChange={(event) => setForm({ ...form, otherQuantity: event.target.value })} className={`${inputClass} w-28`}/> : null}</div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-bold text-slate-700">4 · Vigencia (desde ahora)</legend>
        <div className="flex flex-wrap gap-2">{VALIDITY_PRESETS.map((preset) => <Chip key={preset.id} active={form.validity === preset.id} onClick={() => setForm({ ...form, validity: preset.id })}>{preset.label}</Chip>)}</div>
      </fieldset>
      <Field label="Campaña (opcional)"><input value={form.campaign} onChange={(event) => setForm({ ...form, campaign: event.target.value })} placeholder={defaultCampaignName(storeName)} className={inputClass}/></Field>
      <div className={`rounded-2xl p-3 text-sm font-semibold ${missing ? "bg-amber-50 text-amber-800" : "bg-slate-50 text-[#041E42]"}`}>{summary}</div>
      <p className="text-xs text-slate-500">Automático: código único y QR por cupón, estado Activo e inicio inmediato. «Enviar a la tienda» manda todo el lote en un solo correo{mailTo ? ` a ${mailTo}` : "; si la tienda no tiene correo, se pide al enviar"}.</p>
    </div>
    <div className="mt-6 flex flex-wrap justify-end gap-3"><button type="button" onClick={onClose} className="rounded-full border px-4 py-2 text-sm font-semibold">Cancelar</button><button type="button" disabled={busy || Boolean(missing)} onClick={() => onGenerate("mail")} className="inline-flex items-center gap-2 rounded-full border border-[#BFD2FF] px-4 py-2 text-sm font-semibold text-[#3150D8] disabled:opacity-50"><Mail className="h-4 w-4"/>Enviar a la tienda</button><button type="submit" disabled={busy || Boolean(missing)} className="inline-flex items-center gap-2 rounded-full bg-[#3150D8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Printer className="h-4 w-4"/>{busy ? "Procesando..." : "Generar e imprimir"}</button></div>
  </form></Modal>;
}
// Activar / desactivar el módulo Cupones desde «Generar cupones» (solo Root,
// SOL-2026-12-18-002). Usa la misma API que Tarifas → Módulos → Cupones: exige motivo
// y, para activar, una contratación vigente (la contratación se registra allá).
function CouponModuleControl({ companyId, onStatus }) {
  const [info, setInfo] = useState(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setInfo(null); setNotice(""); setReason(""); onStatus(null);
      try {
        const response = await authenticatedFetch(`/api/cupones/modulo/${encodeURIComponent(companyId)}`, { cache: "no-store" });
        const body = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (!response.ok) throw new Error(body.error || "No fue posible revisar el módulo de cupones.");
        setInfo(body.data); onStatus(body.data.status);
      } catch (error) { if (!cancelled) { setInfo({ error: error.message }); onStatus(COUPON_MODULE_STATUS.NOT_CONTRACTED); } }
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [companyId, onStatus]);
  async function changeState(enabled) {
    if (saving) return;
    if (reason.trim().length < 3) { setNotice("Indica el motivo del cambio (mínimo 3 caracteres)."); return; }
    setSaving(true); setNotice("");
    try {
      const response = await authenticatedFetch(`/api/cupones/modulo/${encodeURIComponent(companyId)}/estado`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled, reason: reason.trim() }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "No fue posible cambiar el estado del módulo.");
      const reload = await authenticatedFetch(`/api/cupones/modulo/${encodeURIComponent(companyId)}`, { cache: "no-store" });
      const reloaded = await reload.json().catch(() => ({}));
      if (reload.ok) { setInfo(reloaded.data); onStatus(reloaded.data.status); }
      setReason(""); setNotice(enabled ? "Módulo activado." : "Módulo desactivado: la empresa queda en solo lectura.");
    } catch (error) { setNotice(error.message); } finally { setSaving(false); }
  }
  if (!info) return <p className="rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">Revisando el módulo de cupones de la empresa…</p>;
  if (info.error) return <p className="rounded-2xl bg-red-50 p-3 text-sm font-semibold text-red-700">{info.error}</p>;
  const active = info.status === COUPON_MODULE_STATUS.ACTIVE;
  const enabled = info.module?.enabled === true;
  const contracted = Boolean(info.contract);
  const endsAt = info.contract?.endsAt ? new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeZone: "America/Santiago" }).format(new Date(info.contract.endsAt)) : null;
  return <div className={`rounded-2xl border p-4 ${active ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className={`text-sm font-bold ${active ? "text-emerald-800" : "text-amber-800"}`}>Módulo de cupones: {COUPON_MODULE_STATUS_LABELS[info.status] || info.status}{active && endsAt ? ` hasta ${endsAt}` : ""}</p>
      {!contracted ? <Link href="/tarifas/modulos/cupones" className="text-sm font-semibold text-[#3150D8] underline">Registrar contratación</Link> : null}
    </div>
    {contracted ? <div className="mt-3 flex flex-wrap items-center gap-2">
      <label htmlFor="module-reason" className="sr-only">Motivo del cambio</label>
      <input id="module-reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Motivo del cambio" className={`${inputClass} max-w-xs`}/>
      {enabled
        ? <button type="button" disabled={saving} onClick={() => void changeState(false)} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-red-200 bg-white px-4 text-sm font-semibold text-red-700 disabled:opacity-50"><Power className="h-4 w-4"/>{saving ? "Guardando..." : "Desactivar módulo"}</button>
        : <button type="button" disabled={saving} onClick={() => void changeState(true)} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-emerald-600 px-4 text-sm font-semibold text-white disabled:opacity-50"><Power className="h-4 w-4"/>{saving ? "Guardando..." : "Activar módulo"}</button>}
    </div> : <p className="mt-2 text-xs text-amber-800">Para activarlo, primero registra la contratación en Tarifas → Módulos → Cupones.</p>}
    {notice ? <p className="mt-2 text-sm font-semibold text-[#041E42]">{notice}</p> : null}
  </div>;
}
function Chip({ active, onClick, children, square = false }) { return <button type="button" aria-pressed={active} onClick={onClick} className={`min-h-11 px-4 text-sm font-semibold ${square ? "rounded-xl" : "rounded-full"} ${active ? "border-2 border-[#3150D8] bg-[#3150D8] text-white" : "border border-[#BFD2FF] bg-white text-[#3150D8]"}`}>{children}</button>; }
function Actions({ onCancel, busy, label }) { return <div className="mt-6 flex justify-end gap-3"><button type="button" onClick={onCancel} className="rounded-full border px-4 py-2 text-sm font-semibold">Cancelar</button><button disabled={busy} className="rounded-full bg-[#3150D8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Procesando..." : label}</button></div>; }
function ActionButton({ onClick, icon: Icon, label, primary = false, disabled = false }) { return <button type="button" onClick={onClick} disabled={disabled} className={`disabled:opacity-50 inline-flex items-center gap-2 rounded-full px-3 py-2 text-sm font-semibold ${primary ? "bg-[#3150D8] text-white" : "border border-[#BFD2FF] text-[#3150D8]"}`}><Icon className="h-4 w-4"/>{label}</button>; }
// Eliminar cupones: acción solo para cupones sin utilizar; los utilizados lo indican.
function DeleteCell({ coupon, canDelete, busy, onDelete }) {
  if (!couponDeletable(coupon)) return <span className="text-xs font-semibold text-slate-500">Utilizado · se conserva</span>;
  if (!canDelete) return <span className="text-xs font-semibold text-slate-400">Solo lectura</span>;
  return <button type="button" disabled={busy} onClick={onDelete} className="inline-flex items-center gap-2 rounded-full border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"><Trash2 className="h-4 w-4"/>Eliminar</button>;
}
function statusLabel(status) { return ({ ACTIVE: "Activo", DRAFT: "Borrador", REDEEMED: "Utilizado", EXPIRED: "Vencido", CANCELLED: "Cancelado" })[status] || status; }
