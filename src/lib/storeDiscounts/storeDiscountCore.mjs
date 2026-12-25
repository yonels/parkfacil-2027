// Off Street — Descuentos por locatario (SOL-2026-11-12-001). Reglas puras que
// comparten la pantalla y la API; la base vuelve a validar cada escritura.
export const STORE_CATEGORIES = Object.freeze([
  { value: "STORE", label: "Tienda" },
  { value: "RESTAURANT", label: "Restaurante" },
  { value: "SERVICE", label: "Servicio" },
]);
export const STORE_NAME_MAX = 60;

export function categoryLabel(value) {
  return STORE_CATEGORIES.find((category) => category.value === value)?.label || "-";
}

export function cleanStoreName(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

// Búsqueda sin distinguir tildes ni mayúsculas.
export function searchKey(value) {
  return cleanStoreName(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

// Solo enteros de 0 a 100 (acepta "15" o 15). Cualquier otro valor: null.
export function parsePercent(value) {
  const text = typeof value === "number" ? String(value) : String(value ?? "").trim();
  if (!/^\d{1,3}$/.test(text)) return null;
  const percent = Number(text);
  return percent <= 100 ? percent : null;
}

// Hoy en Chile, "AAAA-MM-DD". El descuento rige hasta el final de su día de expiración.
export function chileToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isIsoDate(value) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(String(value ?? ""))) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function formatIsoDate(value) {
  return isIsoDate(value) ? value.split("-").reverse().join("-") : "-";
}

export const STORE_STATUS = Object.freeze({ current: "Vigente", expired: "Vencido", inactive: "Inactivo" });
export function storeStatus(store, today = chileToday()) {
  if (!store.active) return "inactive";
  return store.expiresOn < today ? "expired" : "current";
}

// previousExpiresOn: al modificar, se acepta conservar una fecha ya vencida.
export function validateStoreInput(input, { today = chileToday(), previousExpiresOn = null } = {}) {
  const errors = {};
  const name = cleanStoreName(input?.name);
  const percent = parsePercent(input?.discountPercent);
  if (!name) errors.name = "Escribe el nombre del locatario.";
  else if (name.length < 2 || name.length > STORE_NAME_MAX) errors.name = `El nombre debe tener entre 2 y ${STORE_NAME_MAX} caracteres.`;
  if (!STORE_CATEGORIES.some((category) => category.value === input?.category)) errors.category = "Elige el tipo de locatario.";
  if (percent === null) errors.discountPercent = "El descuento debe ser un número entero entre 0 y 100.";
  if (!isIsoDate(input?.expiresOn)) errors.expiresOn = "Indica la fecha de expiración.";
  else if (input.expiresOn < today && input.expiresOn !== previousExpiresOn) errors.expiresOn = "La fecha de expiración no puede ser anterior a hoy.";
  return { ok: Object.keys(errors).length === 0, errors, row: { name, category: input?.category, discountPercent: percent, expiresOn: input?.expiresOn } };
}

export function storeFromDb(row) {
  if (!row) return null;
  return {
    id: row.id,
    parkingId: row.parking_id,
    name: row.name,
    category: row.category,
    discountPercent: Number(row.discount_percent),
    expiresOn: row.expires_on,
    createdAt: row.created_at,
    createdByEmail: row.created_by_email || "",
    active: row.status === "ACTIVE",
    updatedAt: row.updated_at,
    updatedByEmail: row.updated_by_email || "",
  };
}

export function filterStores(stores, { parkingId, text = "", category = "", status = "", today = chileToday() } = {}) {
  const term = searchKey(text);
  return (stores || [])
    .filter((store) => store.parkingId === parkingId
      && (!term || searchKey(store.name).includes(term))
      && (!category || store.category === category)
      && (!status || storeStatus(store, today) === status))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

export function storeCounts(stores, parkingId, today = chileToday()) {
  const own = (stores || []).filter((store) => store.parkingId === parkingId);
  const count = (status) => own.filter((store) => storeStatus(store, today) === status).length;
  return { current: count("current"), expired: count("expired"), inactive: count("inactive"), total: own.length };
}
