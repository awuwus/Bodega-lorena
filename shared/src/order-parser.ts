/**
 * Lee el texto de un pedido de WhatsApp y lo convierte en ítems del carrito.
 *
 *   "Hola, buenos días. 1 kg de papa, 2 leches gloria, medio de tomate,
 *    S/2 de limón y 10 panes. Gracias"
 *
 * No intenta ser inteligente de más: lo que no entiende queda en `unmatched`
 * y lo que tiene dudas (dos productos igual de probables, falta el peso) se
 * marca para que la persona de la bodega lo revise antes de cobrar.
 */
import { lineSubtotalCents, toCents, unitsForAmount, weightForAmountMilli } from './money.ts';
import { normalize, searchScored, type Searchable } from './search.ts';

export interface ParsableProduct extends Searchable {
  id: number;
  saleType: 'UNIT' | 'WEIGHT' | 'PACK';
  priceCents: number;
  sellByAmount?: boolean;
}

export type ParsedMethod = 'BUTTON' | 'MANUAL_WEIGHT' | 'BY_AMOUNT';

export interface ParsedItem<T extends ParsableProduct = ParsableProduct> {
  /** Fragmento original del mensaje del que salió este ítem. */
  source: string;
  product: T;
  /** Cantidad en milésimas (kg o unidades×1000). null = falta pesar (producto por peso sin cantidad). */
  quantityMilli: number | null;
  /** Subtotal en céntimos, o null si falta el peso. */
  subtotalCents: number | null;
  method: ParsedMethod;
  /** Otros productos igual de probables ("papa blanca" / "papa amarilla"). */
  alternatives: T[];
  /** Aviso para la persona que arma el pedido. */
  note?: string;
}

export interface ParsedOrder<T extends ParsableProduct = ParsableProduct> {
  items: ParsedItem<T>[];
  /** Fragmentos que no se pudieron relacionar con ningún producto. */
  unmatched: string[];
}

const NUMBER_WORDS: Record<string, number> = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7,
  ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20,
};

const FRACTION_WORDS: Record<string, number> = {
  medio: 0.5, media: 0.5, cuarto: 0.25, 'un cuarto': 0.25, 'tres cuartos': 0.75,
};

const FILLERS = [
  'hola', 'buenas', 'buenos dias', 'buen dia', 'buenas tardes', 'buenas noches', 'por favor',
  'porfa', 'porfis', 'pf', 'quiero', 'quisiera', 'necesito', 'me manda', 'me mandas', 'mandame',
  'mandeme', 'me das', 'dame', 'deme', 'ponme', 'ponga', 'favor', 'gracias', 'muchas gracias',
  'pedido', 'para recoger', 'paso a recoger', 'paso por', 'recojo', 'dona', 'senora', 'vecino',
  'vecina', 'casero', 'casera', 'ok', 'listo', 'si', 'confirmado', 'ahorita', 'mas tarde', 'hoy',
  'manana', 'tienen', 'tiene', 'tienes', 'hay', 'cuanto cuesta', 'cuanto esta', 'cuanto', 'cuesta', 'precio del', 'precio de',
];
const FILLER_RE = new RegExp(`\\b(?:${FILLERS.sort((a, b) => b.length - a.length).join('|')})\\b`, 'g');

function numberFrom(token: string): number | null {
  if (/^\d+\/\d+$/.test(token)) {
    const [a, b] = token.split('/').map(Number);
    return a !== undefined && b ? a / b : null;
  }
  if (/^\d+(?:\.\d+)?$/.test(token)) return Number(token);
  return NUMBER_WORDS[token] ?? FRACTION_WORDS[token] ?? null;
}

/** "kilo y medio" -> "1.5 kg": se resuelve antes de separar el mensaje por " y ". */
function expandKiloAndHalf(text: string): string {
  return text.replace(
    /\b(\d+|un|una|uno|dos|tres|cuatro|cinco)\s*(?:kg|kgs|kilos?)\s+y\s+(medio|media|cuarto)\b/gi,
    (_all, qty: string, frac: string) => {
      const base = numberFrom(qty.toLowerCase()) ?? 1;
      const extra = frac.toLowerCase() === 'cuarto' ? 0.25 : 0.5;
      return `${base + extra} kg`;
    },
  ).replace(/\b(?:kilo|kg)\s+y\s+(medio|media)\b/gi, '1.5 kg');
}

/** Separa el mensaje en un fragmento por producto. */
function splitSegments(text: string): string[] {
  return expandKiloAndHalf(text.replace(/(\d),(\d)/g, '$1.$2'))
    .split(/[,;\n!?]+|\.\s+|\s+y\s+|\s+\+\s+|\s+ademas\s+|\s+tambien\s+|\s+con\s+/i)
    .map((part) => part.trim())
    .filter(Boolean);
}

interface Quantity {
  /** Peso en kg o cantidad de unidades. */
  value: number | null;
  kind: 'weight' | 'count' | 'amount' | 'none';
  rest: string;
}

/** Extrae la cantidad del fragmento (ya normalizado) y devuelve lo que sobra. */
function extractQuantity(segment: string): Quantity {
  let n = segment;

  // Monto en soles: "s/2", "s/ 1.50", "2 soles"
  let m = /\bs\/\.?\s*(\d+(?:\.\d+)?)/.exec(n) ?? /(\d+(?:\.\d+)?)\s*(?:soles|sol)\b/.exec(n);
  if (m?.[1]) {
    return { value: Number(m[1]), kind: 'amount', rest: n.replace(m[0], ' ') };
  }

  // Peso: "1 kg", "1/2 kilo", "250 g"
  m = /(\d+(?:\.\d+)?|\d+\/\d+)\s*(?:kg|kgs|kilos?|kilogramos?)\b/.exec(n);
  if (m?.[1]) {
    const v = numberFrom(m[1]);
    if (v !== null) return { value: v, kind: 'weight', rest: n.replace(m[0], ' ') };
  }
  m = /(\d+(?:\.\d+)?)\s*(?:g|gr|grs|gramos?)\b/.exec(n);
  if (m?.[1]) return { value: Number(m[1]) / 1000, kind: 'weight', rest: n.replace(m[0], ' ') };

  // "medio kilo", "un cuarto de kilo", "dos kilos"
  m = /\b(tres cuartos|un cuarto|cuarto|medio|media|un|una|uno|dos|tres|cuatro|cinco)\s+(?:de\s+)?(?:kg|kilos?)\b/.exec(n);
  if (m?.[1]) {
    const v = numberFrom(m[1]);
    if (v !== null) return { value: v, kind: 'weight', rest: n.replace(m[0], ' ') };
  }
  // "un kilo de papa" ya se cubrió; "kilo de papa" sin número = 1 kg
  m = /\b(?:kg|kilos?)\b/.exec(n);
  if (m) return { value: 1, kind: 'weight', rest: n.replace(m[0], ' ') };

  // Docenas: "media docena de huevos", "2 docenas"
  if (/\bmedia docena\b/.test(n)) {
    return { value: 6, kind: 'count', rest: n.replace(/\bmedia docena\b/, ' ') };
  }
  m = /\b(\d+|un|una|dos|tres)?\s*docenas?\b/.exec(n);
  if (m) {
    const times = m[1] ? (numberFrom(m[1]) ?? 1) : 1;
    return { value: times * 12, kind: 'count', rest: n.replace(m[0], ' ') };
  }

  // "medio de tomate" / "cuarto de papa": fracción de kilo sin decir "kilo"
  m = /^(tres cuartos|un cuarto|cuarto|medio|media)\b(?:\s+de)?/.exec(n);
  if (m?.[1]) {
    const v = numberFrom(m[1]);
    if (v !== null) return { value: v, kind: 'weight', rest: n.replace(m[0], ' ') };
  }

  // Cantidad al inicio: "10 panes", "dos leches", "3x galletas"
  m = /^(\d+|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte)\s*(?:x|unidades?|und|u)?\b/.exec(n);
  if (m?.[1]) {
    const v = numberFrom(m[1]);
    if (v !== null) {
      n = n.replace(m[0], ' ');
      return { value: v, kind: 'count', rest: n };
    }
  }
  // Cantidad al final: "leche 2"
  m = /\b(\d+)\s*$/.exec(n);
  if (m?.[1]) return { value: Number(m[1]), kind: 'count', rest: n.replace(m[0], ' ') };

  return { value: null, kind: 'none', rest: n };
}

function cleanName(text: string): string {
  return text
    .replace(FILLER_RE, ' ')
    .replace(/\b(?:de|del|la|el|los|las|unos|unas|un|una|me|mi|y|a|al|en|para|por)\b/g, ' ')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Variantes en singular: "panes" -> "pan", "leches" -> "leche", "limones" -> "limon". */
function singularVariants(name: string): string[] {
  const variants = new Set<string>([name]);
  const mapWords = (fn: (w: string) => string) =>
    name.split(' ').map((w) => (w.length > 3 ? fn(w) : w)).join(' ');
  variants.add(mapWords((w) => w.replace(/ones$/, 'on')));
  variants.add(mapWords((w) => w.replace(/s$/, '')));
  variants.add(mapWords((w) => w.replace(/es$/, '')));
  variants.add(mapWords((w) => w.replace(/ces$/, 'z')));
  return [...variants];
}

const MIN_SCORE = 50;

function findProduct<T extends ParsableProduct>(
  products: readonly T[],
  name: string,
): { product: T; alternatives: T[] } | null {
  for (const variant of singularVariants(name)) {
    const results = searchScored(products, variant, 6);
    const best = results[0];
    if (best && best.score >= MIN_SCORE) {
      const alternatives = results
        .slice(1)
        .filter((r) => r.score === best.score)
        .map((r) => r.product);
      return { product: best.product, alternatives };
    }
  }
  return null;
}

export function parseOrderText<T extends ParsableProduct>(text: string, products: readonly T[]): ParsedOrder<T> {
  const items: ParsedItem<T>[] = [];
  const unmatched: string[] = [];

  for (const raw of splitSegments(text)) {
    const segment = normalize(raw);
    const quantity = extractQuantity(segment);
    const name = cleanName(quantity.rest);
    if (!name) {
      // "Hola", "buenos días", "gracias": no hay producto, no es un error.
      const withoutFillers = cleanName(segment);
      if (withoutFillers && quantity.kind !== 'none') unmatched.push(raw);
      continue;
    }

    const found = findProduct(products, name);
    if (!found) {
      unmatched.push(raw);
      continue;
    }
    const { product, alternatives } = found;
    const item: ParsedItem<T> = {
      source: raw,
      product,
      quantityMilli: null,
      subtotalCents: null,
      method: 'BUTTON',
      alternatives,
    };

    if (product.saleType === 'WEIGHT') {
      if (quantity.kind === 'amount' && quantity.value !== null) {
        const amountCents = toCents(quantity.value);
        item.quantityMilli = weightForAmountMilli(amountCents, product.priceCents);
        item.subtotalCents = amountCents; // se cobra el monto que pidió el cliente
        item.method = 'BY_AMOUNT';
      } else if (quantity.kind === 'weight' && quantity.value !== null) {
        item.quantityMilli = Math.round(quantity.value * 1000);
        item.subtotalCents = lineSubtotalCents(item.quantityMilli, product.priceCents);
        item.method = 'MANUAL_WEIGHT';
      } else {
        item.note = 'Falta el peso: se pesa al armar el pedido';
      }
    } else if (quantity.kind === 'amount' && quantity.value !== null) {
      const amountCents = toCents(quantity.value);
      const units = unitsForAmount(amountCents, product.priceCents);
      if (units < 1) {
        item.note = 'El monto no alcanza para una unidad';
      } else {
        item.quantityMilli = units * 1000;
        item.subtotalCents = units * product.priceCents;
        item.method = 'BY_AMOUNT';
        if (!product.sellByAmount) item.note = `S/ ${quantity.value} equivalen a ${units} unidad(es): confirmar con el cliente`;
      }
    } else {
      const count = quantity.kind === 'count' && quantity.value !== null ? quantity.value : 1;
      const units = quantity.kind === 'weight' ? 1 : count;
      item.quantityMilli = Math.round(units * 1000);
      item.subtotalCents = lineSubtotalCents(item.quantityMilli, product.priceCents);
      if (quantity.kind === 'weight') item.note = 'Pidió por peso un producto por unidad: confirmar la cantidad';
    }

    if (alternatives.length > 0) {
      item.note = [item.note, `¿${[product, ...alternatives].map((p) => p.name).join(' o ')}?`]
        .filter(Boolean)
        .join(' · ');
    }
    items.push(item);
  }

  return { items, unmatched };
}
