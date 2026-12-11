/**
 * Cálculos de dinero sin errores de coma flotante.
 *
 * - Montos en CÉNTIMOS enteros (S/ 4.20 -> 420).
 * - Cantidades en MILÉSIMAS enteras (0.250 kg -> 250, 3 unidades -> 3000).
 *
 * La base de datos guarda Decimal(10,2) y Decimal(10,3); estos helpers
 * convierten de ida y vuelta.
 */

export type RoundingMode = 'DOWN' | 'NEAREST';

function scaleToInt(value: number | string, factor: number, label: string): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(n)) throw new Error(`${label} inválido: ${String(value)}`);
  const sign = n < 0 ? -1 : 1;
  // El pequeño margen evita que 1.005 * 100 = 100.4999... se redondee hacia abajo.
  return sign * Math.round(Math.abs(n) * factor + 1e-7);
}

/** Soles -> céntimos. Acepta number o string ("4.20"). */
export function toCents(value: number | string): number {
  return scaleToInt(value, 100, 'Monto');
}

/** Cantidad -> milésimas. Acepta number o string ("0.250"). */
export function toMilli(value: number | string): number {
  return scaleToInt(value, 1000, 'Cantidad');
}

/** Céntimos -> "4.20" (formato que acepta un campo Decimal(10,2)). */
export function centsToDecimal(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Milésimas -> "0.250" (formato que acepta un campo Decimal(10,3)). */
export function milliToDecimal(milli: number): string {
  return (milli / 1000).toFixed(3);
}

/** Céntimos -> "S/ 4.20". */
export function formatSoles(cents: number): string {
  const abs = (Math.abs(cents) / 100).toFixed(2);
  return cents < 0 ? `-S/ ${abs}` : `S/ ${abs}`;
}

/** Milésimas de kg -> "0.250 kg". */
export function formatKg(milli: number): string {
  return `${(milli / 1000).toFixed(3)} kg`;
}

/**
 * Subtotal de una línea: cantidad × precio, redondeado al céntimo (mitad hacia arriba).
 * 0.512 kg × S/ 3.00 = S/ 1.536 -> 154 céntimos.
 */
export function lineSubtotalCents(quantityMilli: number, unitPriceCents: number): number {
  const product = quantityMilli * unitPriceCents; // en cienmilésimas de sol
  if (product >= 0) return Math.floor((product + 500) / 1000);
  return -Math.floor((-product + 500) / 1000);
}

export interface RoundingResult {
  totalCents: number;
  adjustmentCents: number;
}

/**
 * Redondeo del total para no dar vueltos imposibles (S/ 4.37 -> S/ 4.30).
 * DOWN redondea a favor del cliente, como exige el Código de Protección al
 * Consumidor; NEAREST va al múltiplo más cercano.
 */
export function applyRounding(
  subtotalCents: number,
  stepCents = 10,
  mode: RoundingMode = 'DOWN',
): RoundingResult {
  if (!Number.isInteger(stepCents) || stepCents <= 0) {
    throw new Error(`Paso de redondeo inválido: ${stepCents}`);
  }
  if (subtotalCents <= 0) return { totalCents: subtotalCents, adjustmentCents: 0 };
  const rounded =
    mode === 'DOWN'
      ? Math.floor(subtotalCents / stepCents) * stepCents
      : Math.floor((subtotalCents + stepCents / 2) / stepCents) * stepCents;
  return { totalCents: rounded, adjustmentCents: rounded - subtotalCents };
}

/**
 * "Dame S/ 2 de limón": peso equivalente en milésimas de kg.
 * S/ 2.00 a S/ 5.00 el kilo -> 400 (0.400 kg).
 */
export function weightForAmountMilli(amountCents: number, pricePerKgCents: number): number {
  if (pricePerKgCents <= 0) throw new Error('El producto no tiene precio por kilo');
  return Math.round((amountCents * 1000) / pricePerKgCents);
}

/**
 * "Dame S/ 2 de pan": cuántas unidades alcanzan.
 * S/ 2.00 a S/ 0.20 cada pan -> 10 unidades.
 */
export function unitsForAmount(amountCents: number, unitPriceCents: number): number {
  if (unitPriceCents <= 0) throw new Error('El producto no tiene precio por unidad');
  return Math.floor(amountCents / unitPriceCents);
}

/** Margen de ganancia sobre el precio de venta, en porcentaje con 1 decimal. */
export function marginPercent(costCents: number, priceCents: number): number | null {
  if (priceCents <= 0) return null;
  return Math.round(((priceCents - costCents) * 1000) / priceCents) / 10;
}

/** Precio para ganar `marginPct` % de la venta: costo ÷ (1 − margen), hacia arriba al paso indicado. */
export function suggestedPriceCents(costCents: number, marginPct: number, stepCents = 10): number | null {
  if (costCents <= 0 || marginPct < 0 || marginPct >= 100) return null;
  return Math.ceil((costCents * 100) / (100 - marginPct) / stepCents) * stepCents;
}

export type PriceAdvice = 'NO_COST' | 'LOSS' | 'LOW' | 'OK' | 'HIGH';

/** ¿El precio está bien para este costo y el margen que se quiere ganar? */
export function priceAdvice(costCents: number, priceCents: number, targetPct: number): PriceAdvice {
  const suggested = suggestedPriceCents(costCents, targetPct);
  if (suggested === null) return 'NO_COST';
  if (priceCents <= costCents) return 'LOSS';
  const margin = marginPercent(costCents, priceCents) ?? 0;
  // Hasta 3 puntos por debajo del objetivo todavía está bien (33 % cuando se quería 35 %).
  if (priceCents < suggested && margin < targetPct - 3) return 'LOW';
  // Por encima del recomendado está bien, salvo que se pase por más de 15 puntos (podría venderse menos).
  return priceCents > suggested && margin > targetPct + 15 ? 'HIGH' : 'OK';
}
