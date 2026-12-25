// Datos del comprobante de pago del POS que deben cuadrar entre sí (SOL-2026-10-18-001).
// Lógica pura, sin React, para probarla con node --test.
import { toOperationalDateTimeParts } from "../dataEntry.mjs";

// «Salida» impresa = hora del cálculo de cobro, ajustada al último minuto cobrado:
// entrada + minutos cobrados. La salida real (exit_at) se registra al confirmar el
// pago, segundos o minutos después del cálculo, y no cuadraría con «Tiempo».
// Así Entrada → Salida es siempre igual a los minutos impresos.
export function receiptExitInstant(stay, quote) {
  const entryMs = Date.parse(stay?.entry_at);
  const minutes = Number(quote?.elapsedMinutes);
  if (Number.isFinite(entryMs) && quote?.elapsedMinutes != null && Number.isFinite(minutes) && minutes >= 0) {
    return new Date(entryMs + minutes * 60_000).toISOString();
  }
  return quote?.snapshot?.calculatedAt || stay?.exit_at || null;
}

// Una línea por franja horaria, agrupando todos los días de la estadía: horario de la
// franja (hora de Chile), nombre, minutos, precio por minuto, monto y cuántas veces se
// aplicó el tope. Los minutos suman «Tiempo» y los montos suman el total, y el largo
// es fijo (una línea por franja horaria) aunque la estadía dure varios días.
export function receiptChargeLines(breakdown) {
  if (breakdown?.kind !== "TIME_BANDS" || !Array.isArray(breakdown.passes)) return [];
  const groups = new Map();
  for (const pass of breakdown.passes) {
    if (!(Number(pass?.minutes) > 0)) continue;
    const key = [pass.setLabel, pass.bandStart, pass.bandEnd, pass.label, pass.minuteAmount, pass.capAmount].join("|");
    const group = groups.get(key) || {
      from: pass.bandStart || toOperationalDateTimeParts(pass.from)?.entryTime || "",
      to: pass.bandEnd || toOperationalDateTimeParts(pass.to)?.entryTime || "",
      label: String(pass.label || "").trim(),
      minutes: 0,
      minuteAmount: Number(pass.minuteAmount || 0),
      amount: 0,
      capAmount: pass.capAmount == null ? null : Number(pass.capAmount),
      capCount: 0,
    };
    group.minutes += Number(pass.minutes);
    group.amount += Number(pass.amount || 0);
    if (pass.capApplied) group.capCount += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.from.localeCompare(b.from) || a.label.localeCompare(b.label, "es"));
}

// Línea «Tarifa» del comprobante: nombre + precio por minuto efectivo cobrado
// («$20 por minuto efectivo»; con varias franjas horarias, «$35, $25 y $20 por
// minuto efectivo»), y «tope aplicado» si corresponde. La APK corta el campo en
// 60 caracteres: si no cabe, se acorta y, como último recurso, se usa el resumen.
export const RECEIPT_RATE_MAX_LENGTH = 60;
// Separador de miles propio: el WebView del equipo omite el punto en montos de 4 dígitos.
export const receiptClp = (value) => `$${String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+$)/g, ".")}`;

// Precio por minuto cobrado: «$30» o, con varias franjas horarias, «$35, $25 y $20».
// Una tarifa simple no trae desglose: su precio viene en rate.minuteAmount. Vacío si la
// tarifa no cobra por minuto (Tramo vencido) o si la estadía es liberada.
export function receiptMinutePrices(breakdown, rate = null) {
  const passes = breakdown?.kind === "TIME_BANDS" && Array.isArray(breakdown.passes)
    ? breakdown.passes.filter((pass) => Number(pass?.minutes) > 0)
    : [];
  if (!passes.length) {
    const amount = Number(rate?.minuteAmount);
    return !breakdown && rate?.billingMode === "EFFECTIVE_MINUTE" && amount > 0 ? receiptClp(amount) : "";
  }
  const prices = [...new Set(passes.map((pass) => Number(pass.minuteAmount || 0)))].sort((a, b) => b - a).map(receiptClp);
  return prices.length === 1 ? prices[0] : `${prices.slice(0, -1).join(", ")} y ${prices[prices.length - 1]}`;
}

export function receiptRateDescription(rateName, breakdown, fallbackSummary = "", rate = null) {
  const name = String(rateName || "").trim();
  const passes = breakdown?.kind === "TIME_BANDS" && Array.isArray(breakdown.passes)
    ? breakdown.passes.filter((pass) => Number(pass?.minutes) > 0)
    : [];
  const join = (...parts) => parts.filter(Boolean).join(" · ");
  const priceList = receiptMinutePrices(breakdown, rate);
  if (!priceList) return join(name, fallbackSummary);
  const capApplied = passes.some((pass) => pass.capApplied);
  const candidates = [
    join(name, `${priceList} por minuto efectivo`, capApplied ? "tope aplicado" : ""),
    join(name, `${priceList} por minuto efectivo`, capApplied ? "tope" : ""),
    join(name, `${priceList} por min. efectivo`, capApplied ? "tope" : ""),
    ...(passes.length ? [] : [join(name, `${priceList}/min`)]),
  ];
  return candidates.find((text) => text.length <= RECEIPT_RATE_MAX_LENGTH) || join(name, fallbackSummary);
}

// Pago liberado (SOL-2026-10-28-003): el comprobante muestra el tiempo liberado sin
// costo. Solo para estadías liberadas con cobro (desglose RELEASED_PAYMENT); las demás
// quedan igual. Líneas «PAGO LIBERADO» a $0 para cada tramo cubierto (entrada → salida
// impresa menos los tramos cobrados) y, si la tarifa es por franja horaria, el detalle
// real de los tramos cobrados. Sin franjas no se imprime un precio por minuto
// inventado: el cobro queda en TOTAL y en la línea Tarifa.
const RELEASED_LABEL = "PAGO LIBERADO";

export function releasedReceiptDetail(breakdown, entryAt, elapsedMinutes) {
  if (breakdown?.kind !== "RELEASED_PAYMENT") return null;
  const entryMs = Date.parse(entryAt);
  const minutes = Number(elapsedMinutes);
  if (!Number.isFinite(entryMs) || !Number.isFinite(minutes) || minutes < 0) return null;
  const endMs = entryMs + minutes * 60_000;
  const intervals = (Array.isArray(breakdown.intervals) ? breakdown.intervals : [])
    .map((interval) => ({ ...interval, startMs: Date.parse(interval.from), stopMs: Date.parse(interval.to) }))
    .filter((interval) => Number.isFinite(interval.startMs) && Number.isFinite(interval.stopMs))
    .sort((a, b) => a.startMs - b.startMs);

  const covered = [];
  let cursor = entryMs;
  for (const interval of intervals) {
    if (interval.startMs > cursor) covered.push([cursor, Math.min(interval.startMs, endMs)]);
    cursor = Math.max(cursor, interval.stopMs);
  }
  if (cursor < endMs) covered.push([cursor, endMs]);

  const time = (ms) => toOperationalDateTimeParts(new Date(ms).toISOString())?.entryTime || "";
  const coveredLines = covered
    .filter(([from, to]) => to - from >= 60_000)
    .map(([from, to]) => ({ from: time(from), to: time(to), label: RELEASED_LABEL, minutes: Math.floor((to - from) / 60_000), minuteAmount: 0, amount: 0, capAmount: null, capCount: 0 }));
  // Los minutos impresos cuadran con los minutos liberados del cálculo de cobro.
  const coveredMinutes = Number.isFinite(Number(breakdown.coveredMinutes)) ? Number(breakdown.coveredMinutes) : coveredLines.reduce((sum, line) => sum + line.minutes, 0);
  const printed = coveredLines.reduce((sum, line) => sum + line.minutes, 0);
  if (coveredLines.length && printed !== coveredMinutes) coveredLines[coveredLines.length - 1].minutes = Math.max(0, coveredLines[coveredLines.length - 1].minutes + coveredMinutes - printed);

  const passes = intervals.flatMap((interval) => (interval.breakdown?.kind === "TIME_BANDS" && Array.isArray(interval.breakdown.passes) ? interval.breakdown.passes : []));
  const bandLines = passes.length ? receiptChargeLines({ kind: "TIME_BANDS", passes }) : [];
  const chargeableMinutes = Number.isFinite(Number(breakdown.chargeableMinutes)) ? Number(breakdown.chargeableMinutes) : intervals.reduce((sum, interval) => sum + Number(interval.minutes || 0), 0);
  return { coveredMinutes, chargeableMinutes, chargeLines: [...coveredLines, ...bandLines] };
}

// Salida liberada a $0 (SOL-2026-11-04-001, D7): usa el mismo comprobante, sin boleta. La
// respuesta de RELEASED_EXIT no trae desglose firmado; se arma con los minutos que calculó
// el servidor. El medio de pago se imprime tal cual (la APK no conoce este valor).
export const RELEASED_EXIT_PAYMENT_METHOD = "Sin cobro";

export function releasedExitReceiptQuote(quote) {
  if (!quote) return null;
  const elapsedMinutes = Number(quote.elapsedMinutes);
  const coveredMinutes = Number(quote.released?.coveredMinutes);
  return {
    ...quote,
    total: 0,
    snapshot: {
      chargeBreakdown: {
        kind: "RELEASED_PAYMENT",
        coveredMinutes: Number.isFinite(coveredMinutes) ? coveredMinutes : Number.isFinite(elapsedMinutes) ? elapsedMinutes : 0,
        chargeableMinutes: 0,
        intervals: [],
      },
    },
  };
}

// Línea «Tarifa» de una estadía liberada: «Diurno · Liberado 57 min · Cobrado 112 min»,
// acortada si no cabe en el largo que imprime la APK.
export function releasedReceiptRateDescription(rateName, detail) {
  const name = String(rateName || "").trim();
  const join = (...parts) => parts.filter(Boolean).join(" · ");
  const released = `Liberado ${detail.coveredMinutes} min`;
  const charged = detail.chargeableMinutes > 0 ? `Cobrado ${detail.chargeableMinutes} min` : "";
  const candidates = [join(name, released, charged), join(name, released), join(released, charged), released];
  return candidates.find((text) => text.length <= RECEIPT_RATE_MAX_LENGTH) || released;
}
