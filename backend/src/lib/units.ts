import { toCents, toMilli } from '@bodega/shared';

/** Cualquier valor numérico de la base (Decimal, number, string) -> céntimos. */
export function cents(value: { toFixed(digits: number): string } | number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number' || typeof value === 'string') return toCents(value);
  return toCents(value.toFixed(2));
}

/** Cualquier valor numérico de la base -> milésimas (kilos/unidades × 1000). */
export function milli(value: { toFixed(digits: number): string } | number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number' || typeof value === 'string') return toMilli(value);
  return toMilli(value.toFixed(3));
}

/** Cantidad con 3 decimales como número (para mostrar). */
export function qty(value: { toFixed(digits: number): string } | null | undefined): number {
  return value ? Number(value.toFixed(3)) : 0;
}

export function iso(date: Date | null | undefined): string | null {
  return date ? date.toISOString() : null;
}
