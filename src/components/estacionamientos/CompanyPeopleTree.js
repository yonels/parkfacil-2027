"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Copy, Eye, KeyRound, Pencil, ShieldCheck, UserPlus, Users } from "lucide-react";
import { authenticatedFetch } from "@/lib/supabaseBrowser";
import { apiErrorMessage, createPersonPayload, displayAccess, draftFromUser, emptyPersonDraft, PEOPLE_ROLES, updatePersonPayload, validatePersonDraft } from "@/lib/companyPeopleCore.mjs";

// Ramas «Administradores» y «Operadores» de una empresa en Estacionamientos,
// con Crear, Ver y Modificar (SOL-2026-12-14-002). No hay eliminar: el acceso
// se quita con estado Inactivo, igual que en Usuarios. «Clave» genera una clave
// temporal con POST /api/usuarios/[id]/credencial (la anterior deja de servir).

const ESTADOS = { active: "Activo", pending: "Pendiente", inactive: "Inactivo" };
const ESTADO_TONE = { active: "bg-emerald-50 text-emerald-700", pending: "bg-amber-50 text-amber-800", inactive: "bg-rose-50 text-rose-700" };
const ROLE_LABEL = { [PEOPLE_ROLES.ADMIN]: "Administrador de empresa", [PEOPLE_ROLES.OPERATOR]: "Operador POS" };
const inputClass = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-[#3150D8]";

export default function CompanyPeopleTree({ company, people, companyParkings = [], onSaved, canManageCredentials = false }) {
  const [open, setOpen] = useState({ [PEOPLE_ROLES.ADMIN]: true, [PEOPLE_ROLES.OPERATOR]: true });
  const [panel, setPanel] = useState(null);
  const parkingIds = companyParkings.map((parking) => parking.id);
  const parkingLabel = (ids = []) => {
    const codes = companyParkings.filter((parking) => ids.includes(parking.id)).map((parking) => parking.code);
    return codes.length ? codes.join(", ") : "Sin estacionamientos";
  };

  const openPanel = (mode, role, user = null) => setPanel({ mode, role, user, draft: user ? draftFromUser(user) : emptyPersonDraft(role), error: "", saving: false, credential: null, revealed: false });
  const setDraft = (field, value) => setPanel((current) => ({ ...current, draft: { ...current.draft, [field]: value }, error: "" }));
  const toggleParking = (id) => setPanel((current) => {
    const list = current.draft.estacionamientos;
    return { ...current, error: "", draft: { ...current.draft, estacionamientos: list.includes(id) ? list.filter((item) => item !== id) : [...list, id] } };
  });

  const save = async (event) => {
    event.preventDefault();
    const errors = validatePersonDraft(panel.draft, panel.mode);
    if (errors.length) { setPanel((current) => ({ ...current, error: errors.join(" ") })); return; }
    let request;
    if (panel.mode === "create") {
      request = { url: "/api/usuarios", method: "POST", body: createPersonPayload(panel.draft, company.id, parkingIds) };
    } else {
      const body = updatePersonPayload(panel.user, panel.draft, parkingIds);
      if (!body) { setPanel((current) => ({ ...current, error: "No hay cambios para guardar." })); return; }
      request = { url: `/api/usuarios/${panel.user.id}`, method: "PATCH", body };
    }
    setPanel((current) => ({ ...current, saving: true, error: "" }));
    try {
      const response = await authenticatedFetch(request.url, { method: request.method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(request.body) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(apiErrorMessage(body, panel.mode === "create" ? "No fue posible crear el usuario." : "No fue posible guardar los cambios."));
      const saved = panel.mode === "create" ? body.data : body.data?.user;
      if (saved?.id) onSaved?.(saved);
      if (panel.mode === "create") setPanel((current) => ({ ...current, mode: "created", saving: false, user: saved, credential: body.credential || null }));
      else setPanel((current) => ({ ...current, mode: "view", saving: false, user: saved || current.user, draft: draftFromUser(saved || current.user), notice: "Cambios guardados." }));
    } catch (error) {
      setPanel((current) => ({ ...current, saving: false, error: error.message }));
    }
  };

  const generateKey = async () => {
    setPanel((current) => ({ ...current, saving: true, error: "" }));
    try {
      const response = await authenticatedFetch(`/api/usuarios/${panel.user.id}/credencial`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(apiErrorMessage(body, "No fue posible generar la clave temporal."));
      setPanel((current) => ({ ...current, mode: "credential", saving: false, revealed: false, credential: body.data || null, notice: body.data?.warning || "" }));
    } catch (error) {
      setPanel((current) => ({ ...current, saving: false, error: error.message }));
    }
  };

  const copyCredential = async () => {
    const credential = panel?.credential;
    if (!credential || !navigator.clipboard) return;
    await navigator.clipboard.writeText(`Usuario: ${displayAccess({ usuarioAcceso: credential.username })}\nClave temporal: ${credential.temporaryPassword}`);
  };

  const branch = (role, title, list) => {
    const isOpen = open[role];
    return (
      <div key={role} className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" aria-expanded={isOpen} onClick={() => setOpen((current) => ({ ...current, [role]: !current[role] }))} className="flex items-center gap-2 py-1 text-left font-semibold text-[#041E42]">
            {isOpen ? <ChevronDown className="h-4 w-4 text-[#3150D8]" /> : <ChevronRight className="h-4 w-4 text-[#3150D8]" />}
            {role === PEOPLE_ROLES.ADMIN ? <ShieldCheck className="h-4 w-4 text-[#3150D8]" /> : <Users className="h-4 w-4 text-[#3150D8]" />}
            {title}
            <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 text-xs font-semibold text-[#3150D8]">{list.length}</span>
          </button>
          <button type="button" onClick={() => openPanel("create", role)} className="inline-flex items-center gap-1.5 rounded-full bg-[#3150D8] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E5EFF]">
            <UserPlus className="h-3.5 w-3.5" /> {role === PEOPLE_ROLES.ADMIN ? "Crear administrador" : "Crear operador"}
          </button>
        </div>
        {isOpen ? (list.length ? (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[760px] border-collapse bg-white text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-3 py-2 font-semibold">Nombre</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Usuario de acceso</th>
                  <th scope="col" className="px-3 py-2 font-semibold">{role === PEOPLE_ROLES.OPERATOR ? "Estacionamientos" : "Teléfono"}</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Estado</th>
                  <th scope="col" className="px-3 py-2 font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {list.map((user) => (
                  <tr key={user.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-semibold text-[#041E42]">{user.nombreCompleto}</td>
                    <td className="px-3 py-2 text-slate-700">{displayAccess(user)}</td>
                    <td className="px-3 py-2 text-slate-700">{role === PEOPLE_ROLES.OPERATOR ? parkingLabel(user.estacionamientos) : user.telefono}</td>
                    <td className="px-3 py-2"><span className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase ${ESTADO_TONE[user.estado] || ESTADO_TONE.pending}`}>{ESTADOS[user.estado] || user.estado}</span></td>
                    <td className="px-3 py-2">
                      <div className="flex gap-2">
                        <button type="button" onClick={() => openPanel("view", role, user)} className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold"><Eye className="h-3.5 w-3.5" /> Ver</button>
                        <button type="button" onClick={() => openPanel("edit", role, user)} className="inline-flex items-center gap-1 rounded-full bg-[#F5F9FF] px-3 py-1.5 text-xs font-semibold text-[#3150D8]"><Pencil className="h-3.5 w-3.5" /> Modificar</button>
                        {canManageCredentials ? <button type="button" onClick={() => openPanel("confirmKey", role, user)} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800"><KeyRound className="h-3.5 w-3.5" /> Clave</button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="pl-6 text-xs text-slate-500">{role === PEOPLE_ROLES.ADMIN ? "Esta empresa aún no tiene administradores." : "Esta empresa aún no tiene operadores."}</p>) : null}
        {panel && panel.role === role ? renderPanel() : null}
      </div>
    );
  };

  const renderPanel = () => {
    const { mode, role, user, draft } = panel;
    const title = mode === "create" ? (role === PEOPLE_ROLES.ADMIN ? "Crear administrador" : "Crear operador") : mode === "edit" ? `Modificar · ${user?.nombreCompleto}` : mode === "created" ? "Usuario creado" : mode === "confirmKey" || mode === "credential" ? `Clave · ${user?.nombreCompleto}` : user?.nombreCompleto;
    const credentialBox = panel.credential ? (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
        <p>Usuario de acceso: <strong>{displayAccess({ usuarioAcceso: panel.credential.username })}</strong></p>
        <p className="mt-1 flex flex-wrap items-center gap-2">Clave temporal: <code className="font-bold">{panel.revealed ? panel.credential.temporaryPassword : "••••••••••••"}</code>
          <button type="button" onClick={() => setPanel((current) => ({ ...current, revealed: !current.revealed }))} className="rounded-full border border-amber-300 px-2.5 py-1 text-xs font-semibold">{panel.revealed ? "Ocultar" : "Mostrar"}</button>
          <button type="button" onClick={copyCredential} className="inline-flex items-center gap-1 rounded-full border border-amber-300 px-2.5 py-1 text-xs font-semibold"><Copy className="h-3.5 w-3.5" /> Copiar</button>
        </p>
        <p className="mt-1 text-xs">Entrégala a la persona: deberá cambiarla en su primer ingreso. No se vuelve a mostrar aquí.</p>
      </div>
    ) : null;
    return (
      <section aria-label={title} className="rounded-2xl border-2 border-[#3150D8] bg-white p-4">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div><h3 className="text-base font-semibold text-[#041E42]">{title}</h3><p className="text-xs text-slate-500">{company.name} · {ROLE_LABEL[role]}</p></div>
          <button type="button" onClick={() => setPanel(null)} className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600">Cerrar</button>
        </div>
        {mode === "view" ? (
          <div className="space-y-3">
            {panel.notice ? <p role="status" className="rounded-xl bg-emerald-50 p-2.5 text-sm font-semibold text-emerald-700">{panel.notice}</p> : null}
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {[
                ["Usuario de acceso", displayAccess(user)],
                ["Estado", ESTADOS[user?.estado] || user?.estado],
                ["Correo de recuperación", user?.recoveryEmail || "No informado"],
                ["Teléfono", user?.telefono || "Sin teléfono informado"],
                ["Último acceso", user?.ultimoAcceso || "Sin acceso registrado"],
                ...(role === PEOPLE_ROLES.OPERATOR ? [["Estacionamientos", parkingLabel(user?.estacionamientos)]] : []),
              ].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-50 px-3 py-2"><dt className="text-xs text-slate-500">{label}</dt><dd className="font-semibold text-slate-800">{value}</dd></div>)}
            </dl>
            <div className="flex flex-wrap justify-end gap-2">
              <Link href={`/usuarios/${user?.id}`} className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700">Abrir ficha completa</Link>
              <button type="button" onClick={() => setPanel((current) => ({ ...current, mode: "edit", notice: "" }))} className="inline-flex items-center gap-1 rounded-full bg-[#F5F9FF] px-3 py-1.5 text-xs font-semibold text-[#3150D8]"><Pencil className="h-3.5 w-3.5" /> Modificar</button>
            </div>
          </div>
        ) : mode === "confirmKey" ? (
          <div className="space-y-3 text-sm">
            {panel.error ? <p role="alert" className="rounded-xl bg-rose-50 p-2.5 text-rose-800">{panel.error}</p> : null}
            <p className="text-slate-700">Se reemplazará la clave actual de <strong>{user?.nombreCompleto}</strong> ({displayAccess(user)}). La clave anterior dejará de servir y la persona deberá cambiar la nueva en su primer ingreso.</p>
            <p className="text-xs text-slate-500">Las claves no se pueden ver: solo se reemplazan.{role === PEOPLE_ROLES.OPERATOR ? " La nueva clave del operador también queda en «Claves de operadores»." : ""}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPanel(null)} className="rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">Cancelar</button>
              <button type="button" onClick={generateKey} disabled={panel.saving} className="inline-flex items-center gap-1.5 rounded-full bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"><KeyRound className="h-4 w-4" />{panel.saving ? "Generando…" : "Generar clave temporal"}</button>
            </div>
          </div>
        ) : mode === "credential" ? (
          <div className="space-y-3 text-sm">
            <p role="status" className="rounded-xl bg-emerald-50 p-2.5 font-semibold text-emerald-700">Clave temporal generada para {user?.nombreCompleto}.</p>
            {panel.notice ? <p className="rounded-xl bg-amber-50 p-2.5 text-amber-900">{panel.notice}</p> : null}
            {credentialBox}
          </div>
        ) : mode === "created" ? (
          <div className="space-y-3 text-sm">
            <p className="rounded-xl bg-emerald-50 p-2.5 font-semibold text-emerald-700">{user?.nombreCompleto || "El usuario"} quedó creado en {company.name}.</p>
            {credentialBox}
          </div>
        ) : (
          <form onSubmit={save} className="space-y-3" noValidate>
            {panel.error ? <p role="alert" className="rounded-xl bg-rose-50 p-2.5 text-sm text-rose-800">{panel.error}</p> : null}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Nombre completo *"><input className={inputClass} value={draft.nombreCompleto} onChange={(event) => setDraft("nombreCompleto", event.target.value)} /></Field>
              <Field label="Usuario de acceso (correo o usuario) *"><input className={inputClass} value={draft.usuarioAcceso} onChange={(event) => setDraft("usuarioAcceso", event.target.value)} autoComplete="off" /></Field>
              <Field label={mode === "create" ? "Correo de recuperación *" : "Correo de recuperación"}><input type="email" className={inputClass} value={draft.recoveryEmail} onChange={(event) => setDraft("recoveryEmail", event.target.value)} /></Field>
              <Field label="Teléfono"><input className={inputClass} value={draft.telefono} onChange={(event) => setDraft("telefono", event.target.value)} /></Field>
              <Field label="Rol"><input className={`${inputClass} bg-slate-50`} value={ROLE_LABEL[role]} disabled /></Field>
              <Field label="Estado"><select className={inputClass} value={draft.estado} onChange={(event) => setDraft("estado", event.target.value)}>{Object.entries(ESTADOS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            </div>
            {role === PEOPLE_ROLES.OPERATOR ? (
              <fieldset className="rounded-xl border border-slate-200 px-3 py-2">
                <legend className="px-1 text-xs font-medium text-slate-500">Estacionamientos de {company.name} con acceso</legend>
                {companyParkings.length ? <div className="flex flex-wrap gap-x-5 gap-y-1">
                  {companyParkings.map((parking) => <label key={parking.id} className="flex min-h-8 items-center gap-2 text-sm"><input type="checkbox" checked={draft.estacionamientos.includes(parking.id)} onChange={() => toggleParking(parking.id)} /> {parking.code} · {parking.name}</label>)}
                </div> : <p className="text-xs text-slate-500">La empresa no tiene estacionamientos.</p>}
              </fieldset>
            ) : null}
            <p className="text-xs text-slate-500">{mode === "create" ? "Se genera una clave temporal que se muestra al crear. La empresa queda fija: es la de esta fila." : "Para quitar el acceso cambia el estado a Inactivo; el usuario no se elimina."}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => (mode === "edit" && user ? setPanel((current) => ({ ...current, mode: "view", draft: draftFromUser(user), error: "" })) : setPanel(null))} className="rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">Cancelar</button>
              <button type="submit" disabled={panel.saving} className="rounded-full bg-[#3150D8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{panel.saving ? "Guardando…" : mode === "create" ? "Crear" : "Guardar cambios"}</button>
            </div>
          </form>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-4 border-l-4 border-[#DCE6FF] pl-4">
      {branch(PEOPLE_ROLES.ADMIN, "Administradores", people.admins)}
      {branch(PEOPLE_ROLES.OPERATOR, "Operadores", people.operators)}
    </div>
  );
}

function Field({ label, children }) {
  return <label className="space-y-1 text-xs font-medium text-slate-600"><span className="block">{label}</span>{children}</label>;
}
