/**
 * Códigos de barras que maneja la bodega:
 *
 * 1. EAN-13 de abarrotes (los que trae el empaque del fabricante).
 * 2. PLU interno de frutas y verduras: "PLU001", "PLU002"... Van impresos en la
 *    hoja plastificada del mostrador (Code 128). Al escanearlos el POS toma el
 *    peso de la balanza.
 * 3. Etiqueta de bolsa pre-pesada: EAN-13 de "peso variable" con prefijo 20-29,
 *    el mismo formato que usan los supermercados:
 *
 *        2 1 | 0 0 0 0 1 | 0 1 0 0 0 | 7
 *        pre | código PLU| gramos    | dígito verificador
 *
 *    La etiqueta guarda el PESO, no el precio: si el precio cambia en 3 días,
 *    la bolsa se cobra con el precio vigente.
 */

export const DEFAULT_PREPACK_PREFIX = '21';
export const PREPACK_MAX_PLU = 99_999;
export const PREPACK_MAX_GRAMS = 99_999;

/** Dígito verificador EAN-13 a partir de los 12 primeros dígitos. */
export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) {
    throw new Error(`Se esperaban 12 dígitos para calcular el EAN-13: "${first12}"`);
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = first12.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return (10 - (sum % 10)) % 10;
}

/** Completa un EAN-13 agregando su dígito verificador. */
export function buildEan13(first12: string): string {
  return first12 + String(ean13CheckDigit(first12));
}

export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  return ean13CheckDigit(code.slice(0, 12)) === code.charCodeAt(12) - 48;
}

function assertPrefix(prefix: string): void {
  if (!/^2\d$/.test(prefix)) {
    throw new Error(`El prefijo de etiquetas de peso debe ser de 20 a 29 (recibido "${prefix}")`);
  }
}

/** Genera el EAN-13 de una bolsa pre-pesada. */
export function encodePrepackBarcode(
  pluCode: number,
  weightKg: number,
  prefix: string = DEFAULT_PREPACK_PREFIX,
): string {
  assertPrefix(prefix);
  if (!Number.isInteger(pluCode) || pluCode < 1 || pluCode > PREPACK_MAX_PLU) {
    throw new Error(`Código PLU fuera de rango (1-${PREPACK_MAX_PLU}): ${pluCode}`);
  }
  const grams = Math.round(weightKg * 1000);
  if (grams < 1 || grams > PREPACK_MAX_GRAMS) {
    throw new Error(`Peso fuera de rango para etiqueta (0.001-99.999 kg): ${weightKg}`);
  }
  return buildEan13(prefix + String(pluCode).padStart(5, '0') + String(grams).padStart(5, '0'));
}

export interface DecodedPrepack {
  pluCode: number;
  grams: number;
  weightKg: number;
}

/** Lee una etiqueta de bolsa pre-pesada. Devuelve null si el código no es una. */
export function decodePrepackBarcode(
  code: string,
  prefix: string = DEFAULT_PREPACK_PREFIX,
): DecodedPrepack | null {
  if (!isValidEan13(code) || !code.startsWith(prefix)) return null;
  const pluCode = Number(code.slice(2, 7));
  const grams = Number(code.slice(7, 12));
  if (pluCode === 0 || grams === 0) return null;
  return { pluCode, grams, weightKg: grams / 1000 };
}

/** Código del PLU impreso en la hoja plastificada: 1 -> "PLU001". */
export function pluBarcode(pluCode: number): string {
  if (!Number.isInteger(pluCode) || pluCode < 1) {
    throw new Error(`Código PLU inválido: ${pluCode}`);
  }
  return `PLU${String(pluCode).padStart(3, '0')}`;
}

/** "PLU001" -> 1. Devuelve null si el texto no es un PLU interno. */
export function parsePluBarcode(code: string): number | null {
  const match = /^PLU(\d{1,5})$/i.exec(code.trim());
  if (!match?.[1]) return null;
  const value = Number(match[1]);
  return value > 0 ? value : null;
}
