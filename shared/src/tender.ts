/**
 * "¿Con cuánto te paga?": sugiere los montos más probables para un total en efectivo.
 *
 * 1. Montos posibles: las combinaciones de billetes y monedas del Perú que cubren el total sin piezas
 *    de sobra (S/ 15.50 → 16 = 10+5+1, 17 = 10+5+2, 20, 50…). Las monedas de céntimos solo entran
 *    cuando el total tiene céntimos (S/ 10.60 → 10.70 = 10+0.50+0.20; S/ 26.70 → 26.80 = 26 + cuatro de 0.20).
 * 2. Cada monto responde a una costumbre (siguiente sol, siguiente 5, billete de 20, completar con
 *    monedas…). La probabilidad de cada costumbre se aprende de los pagos pasados de la bodega por
 *    tramos de total; con pocos datos mandan pesos iniciales típicos (suavizado bayesiano).
 * Todo en céntimos.
 */

export type TenderHabit = 'UP_1' | 'UP_5' | 'UP_10' | 'UP_20' | 'BILL_50' | 'BILL_100' | 'BILL_200' | 'COINS' | 'CENTS_50' | 'CENTS_SMALL';
export type TenderBucket = 'B5' | 'B10' | 'B20' | 'B50' | 'BIG';
/** Veces que se vio cada costumbre ('OTHER' = pagos que no calzan con ninguna). */
export type TenderCounts = Partial<Record<TenderHabit | 'OTHER', number>>;

export interface TenderStats {
  /** Pagos en efectivo analizados. */
  samples: number;
  buckets: Partial<Record<TenderBucket, TenderCounts>>;
}

export interface TenderSuggestion {
  cents: number;
  /** Probabilidad estimada (0–1) de que el cliente pague con este monto, entre los que no pagan exacto. */
  probability: number;
}

/** Billetes (S/ 200…10) y monedas (S/ 5, 2, 1) del Perú, en céntimos. */
const SOLES_PIECES = [20000, 10000, 5000, 2000, 1000, 500, 200, 100];
/** Monedas de céntimos: solo se usan si el total tiene céntimos, para completar los soles justos. */
const CENT_PIECES = [50, 20, 10];
/** Hasta cuántas monedas de céntimos se juntan para completar (26.80 = cuatro de 0.20). */
const MAX_CENT_COINS = 4;
/** Nadie entrega más de 4 billetes o monedas para una compra: 5+2+2+2+2 = 13 no es una sugerencia útil. */
const MAX_PIECES = 4;

/** Costumbres de "redondear hacia arriba" y el múltiplo al que llevan. */
const ROUND_UP: Array<[TenderHabit, number]> = [
  ['UP_1', 100],
  ['UP_5', 500],
  ['UP_10', 1000],
  ['UP_20', 2000],
  ['BILL_50', 5000],
  ['BILL_100', 10000],
  ['BILL_200', 20000],
];

/** Pesos iniciales por tramo (como si ya se hubieran visto ~12 pagos típicos). */
const PRIOR: Record<TenderBucket, TenderCounts> = {
  B5: { UP_1: 1.5, UP_5: 3, UP_10: 3, UP_20: 1.5, BILL_50: 0.3, BILL_100: 0.2, BILL_200: 0.05, COINS: 0.3, CENTS_50: 0.8, CENTS_SMALL: 0.3, OTHER: 0.5 },
  B10: { UP_1: 1.5, UP_5: 2, UP_10: 3.5, UP_20: 2.5, BILL_50: 0.8, BILL_100: 0.3, BILL_200: 0.05, COINS: 0.8, CENTS_50: 1.2, CENTS_SMALL: 0.5, OTHER: 0.5 },
  B20: { UP_1: 1.5, UP_5: 2.5, UP_10: 2.5, UP_20: 3, BILL_50: 1.2, BILL_100: 0.6, BILL_200: 0.1, COINS: 1.2, CENTS_50: 1.2, CENTS_SMALL: 0.5, OTHER: 0.5 },
  B50: { UP_1: 1, UP_5: 1.5, UP_10: 2.5, UP_20: 1.5, BILL_50: 2.5, BILL_100: 1.5, BILL_200: 0.3, COINS: 1.2, CENTS_50: 1, CENTS_SMALL: 0.4, OTHER: 0.5 },
  BIG: { UP_1: 0.5, UP_5: 1, UP_10: 2.5, UP_20: 1.5, BILL_50: 1.5, BILL_100: 3, BILL_200: 1, COINS: 0.8, CENTS_50: 0.5, CENTS_SMALL: 0.2, OTHER: 0.5 },
};

/** Con cuántos pagos en un tramo ya se puede decir "lo más común". */
export const TENDER_CONFIDENT_SAMPLES = 20;

export function tenderBucket(totalCents: number): TenderBucket {
  if (totalCents <= 500) return 'B5';
  if (totalCents <= 1000) return 'B10';
  if (totalCents <= 2000) return 'B20';
  if (totalCents <= 5000) return 'B50';
  return 'BIG';
}

/** Grupos de 1 a 4 monedas de céntimos, de mayor a menor: [50], [50, 20], [20, 20, 20, 20]… */
const CENT_COMBOS: number[][] = (() => {
  const out: number[][] = [];
  const go = (from: number, picked: number[]) => {
    if (picked.length) out.push(picked);
    if (picked.length === MAX_CENT_COINS) return;
    for (let i = from; i < CENT_PIECES.length; i++) go(i, [...picked, CENT_PIECES[i]!]);
  };
  go(0, []);
  return out;
})();

/**
 * Si el total tiene céntimos, el cliente puede dar los soles justos y completar con monedas de céntimos
 * (hasta 4) sin que sobre ninguna: S/ 18.10 → 18.20 o 18.50; S/ 10.60 → 10.70 (0.50 + 0.20);
 * S/ 26.70 → 26.80 (cuatro de 0.20). Para cada monto dice si se completa con una moneda de 50.
 */
function centsPayments(totalCents: number): Map<number, boolean> {
  const rest = totalCents % 100;
  const out = new Map<number, boolean>();
  if (rest === 0) return out;
  const soles = totalCents - rest;
  for (const combo of CENT_COMBOS) {
    const sum = combo.reduce((s, c) => s + c, 0);
    // Sin moneda de sobra (si se quita la más chica ya no alcanza), y si llega al sol entero ya lo cubren
    // los soles (S/ 4.90 → 5).
    if (sum > rest && sum - Math.min(...combo) < rest && sum < 100) {
      out.set(soles + sum, (out.get(soles + sum) ?? false) || combo.includes(50));
    }
  }
  return out;
}

/**
 * Montos que se pueden entregar con billetes y monedas sin piezas de sobra (si se quita la más chica,
 * ya no alcanza), con 4 piezas como máximo, mayores que el total y de menor a mayor.
 */
export function minimalPayments(totalCents: number): number[] {
  if (totalCents <= 0) return [];
  const pieces = SOLES_PIECES;
  const found = new Set<number>(centsPayments(totalCents).keys());
  // Se agregan piezas de mayor a menor; al cubrir el total la última es la más chica, así que no sobra ninguna.
  const go = (from: number, sum: number, used: number) => {
    for (let i = from; i < pieces.length; i++) {
      const piece = pieces[i]!;
      if (sum + piece * (MAX_PIECES - used) < totalCents) break; // ni con todas las piezas que quedan se llega
      const next = sum + piece;
      if (next >= totalCents) {
        if (next > totalCents) found.add(next);
      } else if (used + 1 < MAX_PIECES) {
        go(i, next, used + 1);
      }
    }
  };
  go(0, 0, 0);
  // Compras muy grandes (más de 4 billetes de 200): se sugieren solo cientos redondos.
  if (!found.size) for (const step of [10000, 20000]) found.add(Math.ceil((totalCents + 1) / step) * step);
  return [...found].sort((a, b) => a - b);
}

/** Costumbres que llevan a cada monto posible para este total. */
export function tenderCandidates(totalCents: number): Array<{ cents: number; habits: TenderHabit[] }> {
  const withCents = centsPayments(totalCents);
  return minimalPayments(totalCents).map((cents) => {
    // Completar con céntimos: con una moneda de 50 (18.50, 10.70) o solo con las de 10 y 20 (18.20, 26.80).
    if (withCents.has(cents)) return { cents, habits: [withCents.get(cents) ? 'CENTS_50' : 'CENTS_SMALL'] };
    const habits = ROUND_UP.filter(([, step]) => Math.ceil(totalCents / step) * step === cents).map(([h]) => h);
    return { cents, habits: habits.length ? habits : ['COINS'] };
  });
}

/**
 * Qué costumbres explican un pago pasado. Si varias llevan al mismo monto (12 → 20 es "siguiente 10"
 * y "siguiente 20"), se reparte el punto entre ellas. El exacto no cuenta (tiene su propio botón).
 */
export function classifyTender(totalCents: number, tenderedCents: number): TenderCounts | null {
  if (totalCents <= 0 || tenderedCents <= totalCents) return null;
  const match = tenderCandidates(totalCents).find((c) => c.cents === tenderedCents);
  if (!match) return { OTHER: 1 };
  const share = 1 / match.habits.length;
  const counts: TenderCounts = {};
  for (const h of match.habits) counts[h] = share;
  return counts;
}

/** Suma pagos (total, entregado) en estadísticas por tramo. */
export function buildTenderStats(payments: Iterable<{ totalCents: number; tenderedCents: number }>): TenderStats {
  const stats: TenderStats = { samples: 0, buckets: {} };
  for (const p of payments) {
    const counts = classifyTender(p.totalCents, p.tenderedCents);
    if (!counts) continue;
    stats.samples += 1;
    const bucket = (stats.buckets[tenderBucket(p.totalCents)] ??= {});
    for (const [habit, n] of Object.entries(counts) as Array<[TenderHabit | 'OTHER', number]>) bucket[habit] = (bucket[habit] ?? 0) + n;
  }
  return stats;
}

const sumCounts = (c: TenderCounts) => Object.values(c).reduce((s, n) => s + (n ?? 0), 0);

/** Pagos vistos en el tramo de este total (para saber si ya hay historia suficiente). */
export function tenderSamplesFor(totalCents: number, stats?: TenderStats | null): number {
  const seen = stats?.buckets[tenderBucket(totalCents)];
  return seen ? Math.round(sumCounts(seen)) : 0;
}

/** Los montos más probables para este total, del más al menos probable (`limit = Infinity` para verlos todos). */
export function rankTenders(totalCents: number, stats?: TenderStats | null, limit = 4): TenderSuggestion[] {
  const bucket = tenderBucket(totalCents);
  const prior = PRIOR[bucket];
  const seen = stats?.buckets[bucket] ?? {};
  const denominator = sumCounts(prior) + sumCounts(seen);
  const habitProb = (h: TenderHabit) => ((prior[h] ?? 0) + (seen[h] ?? 0)) / denominator;
  const candidates = tenderCandidates(totalCents);
  // "Completar con monedas" y "con céntimos" pueden llevar a varios montos: se prefiere el más cercano.
  const spread = (habit: 'COINS' | 'CENTS_50' | 'CENTS_SMALL') => {
    const list = candidates.filter((c) => c.habits[0] === habit);
    const norm = list.reduce((s, _, i) => s + 1 / (i + 1), 0);
    return new Map(list.map((c, i) => [c.cents, habitProb(habit) * (1 / (i + 1)) / norm]));
  };
  const spreads = [spread('COINS'), spread('CENTS_50'), spread('CENTS_SMALL')];
  return candidates
    .map((c) => ({
      cents: c.cents,
      probability: spreads.find((m) => m.has(c.cents))?.get(c.cents) ?? c.habits.reduce((s, h) => s + habitProb(h), 0),
    }))
    .sort((a, b) => b.probability - a.probability || a.cents - b.cents)
    .slice(0, limit);
}
