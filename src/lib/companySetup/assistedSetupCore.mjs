// Alta asistida (SOL-2026-12-24-002, etapa A): contratos firmados del CRM →
// «Por habilitar» y borrador precargado del asistente «Nueva empresa».
// Funciones puras. No crean nada: Root confirma en el paso 3.
//
// Regla del usuario: un RUT ya creado no permite crear otra empresa, pero sí
// otros estacionamientos de esa empresa en otras ubicaciones (sucursales).

import { contractNote, emptyWizardDraft, formatRut, parseRut } from "./companySetupWizardCore.mjs";

const text = (value) => String(value ?? "").trim();
const PLAN_BY_CRM = { start: "Esencial", business: "Profesional", enterprise: "Enterprise" };

// Respuesta del CRM → lista segura, solo con los campos esperados.
export function normalizeCrmContracts(body) {
  const list = Array.isArray(body?.contratos) ? body.contratos : [];
  const clean = (value) => (typeof value === "string" ? value.trim().slice(0, 300) : "");
  return list
    .filter((item) => clean(item?.numero) && ["Firmado", "Vigente"].includes(item?.estado))
    .map((item) => {
      const rut = parseRut(item.rut);
      const site = item.estacionamiento || {};
      return {
        number: clean(item.numero), status: item.estado, signedOn: clean(item.fechaFirma) || null, requestId: clean(item.solicitud) || null,
        rut: rut ? formatRut(rut) : clean(item.rut), rutValid: Boolean(rut),
        businessName: clean(item.razonSocial), businessActivity: clean(item.giro), contactEmail: clean(item.correo), mobilePhone: clean(item.telefono),
        address: clean(item.direccion), district: clean(item.comuna), city: clean(item.ciudad), region: clean(item.region),
        representative: clean(item.representante), representativeEmail: clean(item.representanteCorreo),
        plan: Object.hasOwn(PLAN_BY_CRM, String(item.plan)) ? PLAN_BY_CRM[item.plan] : "", contractPlan: clean(item.planContrato),
        spaces: Number.isSafeInteger(item.plazas) && item.plazas > 0 ? item.plazas : null,
        parking: { name: clean(site.nombre), address: clean(site.direccion), district: clean(site.comuna), city: clean(site.ciudad), region: clean(site.region) },
      };
    });
}

export function contractNumbersInNote(note) {
  return [...String(note ?? "").matchAll(/Contrato CRM (\S+)/g)].map((match) => match[1]);
}

// Saca los contratos ya habilitados (por la nota) y marca los que tienen un
// RUT existente. companies/parkings: filas de la base de datos.
export function pendingContracts(contracts, companies = [], parkings = []) {
  const used = new Set([...companies.map((item) => item.notes), ...parkings.map((item) => item.description)].flatMap(contractNumbersInNote));
  const byRut = new Map(companies.filter((item) => item.rut_number && item.rut_dv).map((item) => [formatRut({ number: String(item.rut_number).replace(/\D/g, ""), dv: String(item.rut_dv).toUpperCase() }), item]));
  return contracts.filter((contract) => !used.has(contract.number)).map((contract) => {
    const company = byRut.get(contract.rut);
    return { ...contract, company: company ? { id: company.id, name: text(company.business_name) || text(company.trade_name) } : null };
  });
}

// Borrador con los pasos 1–3 precargados; ninguno queda dado por hecho.
export function draftFromContract(contract) {
  const base = emptyWizardDraft();
  const hasSite = Boolean(contract.parking.address);
  const site = hasSite ? contract.parking : { ...contract.parking, address: contract.address, district: contract.district, city: contract.city, region: contract.region };
  return {
    ...base,
    company: {
      ...base.company, rut: contract.rut, businessName: contract.businessName, businessActivity: contract.businessActivity, contactEmail: contract.contactEmail, representativeEmail: contract.representativeEmail || "",
      mobilePhone: contract.mobilePhone, address: contract.address, district: contract.district, city: contract.city, region: contract.region, plan: contract.plan,
    },
    parking: { ...base.parking, name: site.name, address: site.address, district: site.district, city: site.city, region: site.region },
    users: { administrator: contract.representative, operator1: "Operador 1", operator2: "Operador 2" },
    origin: {
      number: contract.number, requestId: contract.requestId, spaces: contract.spaces, contractPlan: contract.contractPlan, representative: contract.representative,
      parkingFromCompany: !hasSite && Boolean(contract.address),
    },
  };
}

// Datos que el contrato y la solicitud no trajeron, por paso.
export function missingAssistedFields(draft) {
  const missing = [];
  const check = (step, value, label) => { if (!text(value)) missing.push({ step, label }); };
  check(1, draft.company.rut, "RUT");
  check(1, draft.company.businessName, "razón social");
  check(1, draft.company.businessActivity, "giro");
  check(1, draft.company.contactEmail, "correo de contacto");
  check(1, draft.company.plan, "plan");
  check(2, draft.parking.name, "nombre del estacionamiento");
  check(2, draft.parking.address, "dirección del estacionamiento");
  check(2, draft.parking.city, "ciudad del estacionamiento");
  check(3, draft.users.administrator, "nombre del administrador");
  return missing;
}

// ¿El borrador del navegador tiene algo que se perdería al reemplazarlo?
export function draftWouldBeLost(draft, contractNumber) {
  if (!draft || draft.createdCompanyId || draft.origin?.number === contractNumber) return false;
  return [draft.company, draft.parking, draft.users].some((section) => Object.values(section || {}).some((value) => text(value)));
}

export function branchFromContract(contract) {
  const { name, address, district, city } = contract.parking;
  return { name, address: district && district !== city && !address.includes(district) ? [address, district].filter(Boolean).join(", ") : address, city };
}

export function validateBranch(branch, existingNames = []) {
  const errors = {};
  const key = (value) => text(value).toLocaleLowerCase("es");
  if (!text(branch?.name)) errors.name = "Escribe el nombre de la sucursal.";
  else if (existingNames.some((name) => key(name) === key(branch.name))) errors.name = "Esta empresa ya tiene un estacionamiento con ese nombre.";
  if (!text(branch?.address)) errors.address = "Escribe la dirección.";
  if (!text(branch?.city)) errors.city = "Escribe la ciudad.";
  if (!text(branch?.code)) errors.code = "Elige un código disponible.";
  return errors;
}

// Cuerpo para POST /api/estacionamientos (misma API que «Nuevo estacionamiento»).
export function buildBranchPayload(branch, company, contract = null) {
  return {
    code: text(branch.code), name: text(branch.name), companyId: company.id, companyName: company.name, type: "OFF_STREET", status: "DRAFT",
    address: text(branch.address), city: text(branch.city), country: "Chile", schedule: "Pendiente de configuración",
    description: ["Sucursal de la empresa.", contractNote(contract)].filter(Boolean).join(" "), accessCount: 0, exitCount: 0,
  };
}

// Borrador de un contrato cuyo RUT resultó tener empresa → contrato para la
// sucursal; null si el borrador se escribió a mano.
export function contractFromDraft(draft) {
  if (!draft?.origin?.number) return null;
  return { number: draft.origin.number, requestId: draft.origin.requestId, spaces: draft.origin.spaces, parking: { ...draft.parking } };
}
