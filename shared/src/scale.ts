/**
 * Lectura de balanzas por puerto serie (USB). La balanza envía el peso sin parar,
 * línea por línea; aquí se interpreta cada línea y se decide cuándo el peso "se quedó quieto".
 */

export interface ScaleReading {
  /** Peso en kg (nunca negativo), con 3 decimales. */
  kg: number;
  /** Lo que dice la propia balanza, si lo informa: ST = estable, US = moviéndose. */
  flag: 'stable' | 'unstable' | null;
}

/**
 * Interpreta una línea típica de balanza:
 *   "ST,GS,  0.250kg"   "US,GS, 1.205 kg"   "  1.205 kg"   "0250 g"   "+001.350"   "W: 0,750 kg"
 * Devuelve null si la línea no trae un peso.
 */
export function parseScaleLine(line: string): ScaleReading | null {
  const text = line.replace(/[\x00-\x1f]/g, ' ').trim();
  if (!text) return null;
  const upper = text.toUpperCase();
  const flag: ScaleReading['flag'] = /(^|[^A-Z])(US|UNSTABLE|MOTION)([^A-Z]|$)/.test(upper)
    ? 'unstable'
    : /(^|[^A-Z])(ST|STABLE)([^A-Z]|$)/.test(upper)
      ? 'stable'
      : null;
  const match = /([+-]?)\s*(\d+(?:[.,]\d+)?)\s*(kg|g|gr|lb)?(?![a-z])/i.exec(text);
  if (!match?.[2]) return null;
  let value = Number(match[2].replace(',', '.'));
  if (!Number.isFinite(value)) return null;
  const unit = match[3]?.toLowerCase();
  if (unit === 'g' || unit === 'gr') value /= 1000;
  else if (unit === 'lb') value *= 0.45359237;
  if (match[1] === '-') value = 0;
  if (value > 1000) return null; // basura: ninguna balanza de mostrador pesa una tonelada
  return { kg: Math.round(value * 1000) / 1000, flag };
}

/**
 * Decide desde cuándo el peso está quieto. Las balanzas reales tiemblan ±1-2 g:
 * mientras el peso no se aleje más de `toleranceKg` del valor de referencia,
 * se considera el mismo peso y el reloj no se reinicia.
 */
export class StabilityTracker {
  private reference: number | null = null;
  private since: number | null = null;

  constructor(private readonly toleranceKg = 0.005) {}

  /** Registra una lectura y devuelve desde cuándo está quieto (ms), o null si se está moviendo. */
  push(kg: number, now: number, flag: ScaleReading['flag'] = null): number | null {
    if (flag === 'unstable') {
      this.reference = kg;
      this.since = null;
      return null;
    }
    if (this.reference === null || Math.abs(kg - this.reference) > this.toleranceKg) {
      this.reference = kg;
      this.since = now;
    } else if (this.since === null) {
      this.since = now;
    }
    return this.since;
  }

  reset(): void {
    this.reference = null;
    this.since = null;
  }
}

/** ¿Lleva quieto al menos `ms`? */
export function isStableFor(stableSince: number | null, now: number, ms: number): boolean {
  return stableSince !== null && now - stableSince >= ms;
}
