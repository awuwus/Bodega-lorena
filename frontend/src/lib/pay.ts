import { applyRounding, type ApiSettings } from '@bodega/shared';

export function applyRoundingFor(subtotalCents: number, settings: ApiSettings, enabled: boolean) {
  if (!settings.roundingEnabled || !enabled) return { totalCents: subtotalCents, adjustmentCents: 0 };
  return applyRounding(subtotalCents, settings.roundingStepCents || 10, settings.roundingMode);
}
