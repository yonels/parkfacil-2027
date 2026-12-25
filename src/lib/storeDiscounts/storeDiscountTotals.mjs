// Descuentos por locatario ya cobrados (SOL-2026-11-12-001, etapa 4): lecturas de apoyo
// para el cierre de turno, los cierres de caja y la recaudación. Salen de las estadías
// pagadas (copia guardada al cobrar), no del % actual del locatario. Sin la migración del
// módulo devuelven vacío: esas pantallas siguen funcionando.
const MISSING = new Set(["42703", "42P01", "PGRST204", "PGRST205"]);
const CHUNK = 200;
const PAGE = 1000;

export function storeDiscountColumnsMissing(error) {
  return MISSING.has(error?.code);
}

async function readPages(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < PAGE) return rows;
  }
}

async function readByIds(ids, build) {
  const rows = [];
  try {
    for (let index = 0; index < ids.length; index += CHUNK) rows.push(...await readPages(() => build(ids.slice(index, index + CHUNK))));
  } catch (error) {
    if (!storeDiscountColumnsMissing(error)) throw error;
    return [];
  }
  return rows;
}

// Turno → { count: salidas con locatario, discountAmount }.
export async function storeDiscountTotalsByShift(db, shiftIds) {
  const rows = await readByIds([...new Set((shiftIds || []).filter(Boolean))], (ids) => db.from("parking_stays")
    .select("id,payment_shift_id,discount_amount").in("payment_shift_id", ids).eq("status", "PAID").not("store_discount_store_id", "is", null));
  const totals = new Map();
  for (const row of rows) {
    const current = totals.get(row.payment_shift_id) || { count: 0, discountAmount: 0 };
    current.count += 1;
    current.discountAmount += Number(row.discount_amount) || 0;
    totals.set(row.payment_shift_id, current);
  }
  return totals;
}

// Para un turno. Nunca lanza: es informativo y no debe impedir ver ni cerrar la caja
// (null = no se pudo leer; la pantalla lo dice en vez de mostrar $0).
export async function storeDiscountTotalsForShift(db, shiftId) {
  try {
    return (await storeDiscountTotalsByShift(db, [shiftId])).get(shiftId) || { count: 0, discountAmount: 0 };
  } catch (error) {
    console.error("[store-discounts:shift]", error?.code, error?.message);
    return null;
  }
}

// Estadía → { name, percent }, solo para pagos con descuento que no viene de un cupón.
export async function storeDiscountsByStay(db, stays) {
  const ids = (stays || []).filter((stay) => Number(stay?.discount_amount) > 0 && !stay.coupon_id).map((stay) => stay.id);
  const rows = await readByIds(ids, (chunk) => db.from("parking_stays")
    .select("id,store_discount_name,store_discount_percent").in("id", chunk).not("store_discount_store_id", "is", null));
  return new Map(rows.map((row) => [row.id, { name: row.store_discount_name, percent: Number(row.store_discount_percent) }]));
}
