import { formatSoles, type SaleType } from '@bodega/shared';

export { formatSoles };

/** "S/ 4.20" sin el prefijo, para cajas de texto. */
export const plain = (cents: number): string => (cents / 100).toFixed(2);

/** Cantidad legible: "0.250 kg", "3 u". */
export function qtyLabel(milli: number, saleType: SaleType): string {
  if (saleType === 'WEIGHT') return `${(milli / 1000).toFixed(3)} kg`;
  const units = milli / 1000;
  return `${Number.isInteger(units) ? units : units.toFixed(2)} ${saleType === 'PACK' ? 'pack' : 'u'}`;
}

/** Precio con su unidad: "S/ 3.50 /kg" o "S/ 1.20 c/u". */
export function priceLabel(cents: number, saleType: SaleType): { price: string; unit: string } {
  return { price: formatSoles(cents), unit: saleType === 'WEIGHT' ? '/kg' : saleType === 'PACK' ? 'pack' : 'c/u' };
}

const LIMA = 'America/Lima';

/** "2026-12-02" en hora de Lima (el día de negocio). */
export function limaDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: LIMA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return parts;
}

export function addDays(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

export function timeLabel(iso: string): string {
  return new Intl.DateTimeFormat('es-PE', { timeZone: LIMA, hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso));
}

export function dateLabel(iso: string, withTime = false): string {
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: LIMA,
    day: '2-digit',
    month: 'short',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: true } : {}),
  }).format(new Date(iso));
}

export function dayLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat('es-PE', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return dateLabel(iso, true);
}

/** Valor de <input type="datetime-local"> (hora de Lima, UTC-5 sin horario de verano) -> ISO. */
export function limaLocalToIso(value: string): string | null {
  if (!value) return null;
  return new Date(`${value}:00-05:00`).toISOString();
}

export function isoToLimaLocal(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() - 5 * 3600_000);
  return d.toISOString().slice(0, 16);
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Algo salió mal. Intenta de nuevo.';
}

/** Teléfono peruano para mostrar: 51987654321 -> 987 654 321. */
export function phoneLabel(phone: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  const local = digits.startsWith('51') && digits.length === 11 ? digits.slice(2) : digits;
  return local.length === 9 ? `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}` : local;
}

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}
