"use client";
// «Agregar sucursal» (SOL-2026-12-24-002): otro estacionamiento Off Street de
// una empresa existente. Usa POST /api/estacionamientos, igual que «Nuevo
// estacionamiento»; no crea empresa ni usuarios.
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { authenticatedFetch } from "@/lib/supabaseBrowser";
import { branchFromContract, buildBranchPayload, validateBranch } from "@/lib/companySetup/assistedSetupCore.mjs";

const inputClass = (error) => `w-full rounded-xl border-[1.5px] px-3 py-2.5 text-sm outline-none focus:border-[#3150D8] ${error ? "border-rose-500 bg-rose-50" : "border-slate-300 bg-white"}`;

function Field({ id, label, error, children }) {
  return (
    <label htmlFor={id} className="block">
      <span className="mb-1 block text-[12.5px] font-bold text-slate-700">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs font-semibold text-rose-600">⚠ {error}</span> : null}
    </label>
  );
}

export default function BranchForm({ company, contract = null, onCancel, onCreated }) {
  const [branch, setBranch] = useState(() => ({ name: "", address: "", city: "", ...(contract ? branchFromContract(contract) : {}), code: "" }));
  const [codes, setCodes] = useState(null);
  const [errors, setErrors] = useState({});
  const [requestError, setRequestError] = useState("");
  const [saving, setSaving] = useState(false);
  const parkings = [...company.parkings.filter((item) => item.id), ...company.otherParkings];

  useEffect(() => {
    let active = true;
    authenticatedFetch("/api/estacionamientos/codigos-disponibles", { cache: "no-store" })
      .then(async (response) => { if (!response.ok) throw new Error(); return response.json(); })
      .then((body) => {
        if (!active) return;
        const list = (body.data || []).map((item) => item.code);
        setCodes(list);
        setBranch((current) => ({ ...current, code: current.code || list[0] || "" }));
      })
      .catch(() => { if (active) { setCodes([]); setRequestError("No fue posible cargar los códigos disponibles."); } });
    return () => { active = false; };
  }, []);

  const set = (field) => (event) => {
    const { value } = event.target;
    setBranch((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  async function submit(event) {
    event.preventDefault();
    const found = validateBranch(branch, parkings.map((item) => item.name));
    setErrors(found); setRequestError("");
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      const response = await authenticatedFetch("/api/estacionamientos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(buildBranchPayload(branch, company, contract)) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.code === "RESOURCE_NOT_FOUND" ? "La empresa no está activa como cliente: actívala antes de agregar una sucursal." : body.error || "No fue posible crear la sucursal.");
      await onCreated(company.id, body.data.id);
    } catch (error) {
      setRequestError(error.message);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <button type="button" onClick={onCancel} className="mb-3 inline-flex items-center gap-1.5 text-sm font-bold text-slate-600 hover:text-[#041E42]"><ArrowLeft className="h-4 w-4" />Volver</button>
      <h2 className="text-xl font-bold text-[#041E42]">Agregar sucursal a {company.name}</h2>
      <p className="mt-1 text-sm text-slate-600">{[company.rut, contract ? `Contrato ${contract.number}` : "", contract?.spaces ? `${contract.spaces} plazas contratadas` : ""].filter(Boolean).join(" · ")}</p>
      {parkings.length ? (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-bold">La empresa ya tiene {parkings.length === 1 ? "este estacionamiento" : "estos estacionamientos"}. Agrega la sucursal solo si es otra ubicación:</p>
          <ul className="mt-1 list-disc pl-5">{parkings.map((item) => <li key={item.id}>{item.name} ({item.code})</li>)}</ul>
        </div>
      ) : null}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field id="br-name" label="Nombre de la sucursal" error={errors.name}><input id="br-name" value={branch.name} onChange={set("name")} placeholder="Ej.: Sucursal Centro" className={inputClass(errors.name)} /></Field>
        <Field id="br-code" label="Código" error={errors.code}>
          <select id="br-code" value={branch.code} onChange={set("code")} disabled={!codes?.length} className={inputClass(errors.code)}>
            {codes?.length ? codes.map((code) => <option key={code} value={code}>{code}</option>) : <option value="">{codes ? "No hay códigos disponibles" : "Cargando…"}</option>}
          </select>
        </Field>
        <Field id="br-address" label="Dirección" error={errors.address}><input id="br-address" value={branch.address} onChange={set("address")} className={inputClass(errors.address)} /></Field>
        <Field id="br-city" label="Ciudad" error={errors.city}><input id="br-city" value={branch.city} onChange={set("city")} className={inputClass(errors.city)} /></Field>
      </div>
      <p className="mt-4 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">Se crea el estacionamiento en Borrador, dentro de la misma empresa. No se crean usuarios: los operadores de la sucursal se agregan después en Usuarios.</p>
      {requestError ? <p role="alert" className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{requestError}</p> : null}
      <div className="mt-5 flex justify-end gap-3">
        <button type="button" onClick={onCancel} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700">Cancelar</button>
        <button type="submit" disabled={saving || !codes?.length} className="rounded-full bg-[#3150D8] px-5 py-2 text-sm font-bold text-white disabled:opacity-60">{saving ? "Creando…" : "Crear sucursal"}</button>
      </div>
    </form>
  );
}
