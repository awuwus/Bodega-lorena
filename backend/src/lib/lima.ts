/**
 * Fechas en hora de Lima. Perú no usa horario de verano: siempre UTC-5.
 * La base guarda instantes (timestamptz); el "día" de ventas y de caja es el
 * día calendario de Lima.
 */
export const LIMA_TZ = 'America/Lima';
const LIMA_OFFSET_MS = -5 * 60 * 60 * 1000;

export interface LimaParts {
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
}

export function limaParts(date: Date): LimaParts {
  const shifted = new Date(date.getTime() + LIMA_OFFSET_MS);
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth() + 1,
    d: shifted.getUTCDate(),
    hh: shifted.getUTCHours(),
    mm: shifted.getUTCMinutes(),
  };
}

/** "2026-12-02" (día calendario de Lima). */
export function limaDateKey(date: Date): string {
  const { y, m, d } = limaParts(date);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Instante en que empieza el día de Lima de `key` ("2026-12-02" -> 00:00 hora Lima). */
export function startOfLimaDay(key: string): Date {
  return new Date(`${key}T00:00:00-05:00`);
}

/** Suma días a una fecha "YYYY-MM-DD" (calendario puro, sin zonas horarias). */
export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Instante de Lima: `daysAgo` días antes de hoy, a `minutes` minutos después de medianoche. */
export function limaInstant(daysAgo: number, minutes: number, now = new Date()): Date {
  const key = addDaysToKey(limaDateKey(now), -daysAgo);
  return new Date(startOfLimaDay(key).getTime() + minutes * 60_000);
}

/** Día de la semana (0 = domingo) de una fecha "YYYY-MM-DD". */
export function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
