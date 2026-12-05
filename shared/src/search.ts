/**
 * Buscador instantáneo de productos: ignora tildes y mayúsculas, entiende
 * alias ("leche" encuentra Gloria, "inka" encuentra Inca Kola) y códigos.
 */

export interface Searchable {
  name: string;
  barcode?: string | null;
  aliases?: readonly string[] | null;
}

/** "Ají Amarillo" -> "aji amarillo" (sin tildes, minúsculas, espacios simples). */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Puntaje de coincidencia (mayor = mejor). 0 = no coincide.
 * Cada palabra que escribió el usuario debe aparecer en algún lado del
 * producto; así "leche glo" encuentra "Leche Gloria evaporada".
 */
export function matchScore(product: Searchable, query: string): number {
  const q = normalize(query);
  if (!q) return 0;
  const name = normalize(product.name);
  const aliases = (product.aliases ?? []).map(normalize);
  const barcode = (product.barcode ?? '').toLowerCase();

  if (barcode && barcode === q) return 1000;
  if (barcode && q.length >= 3 && barcode.includes(q)) return 300;

  const words = q.split(' ');
  const nameWords = name.split(' ');
  const haystacks = [name, ...aliases];
  let total = 0;

  for (const word of words) {
    let best = 0;
    for (const alias of aliases) {
      if (alias === word) best = Math.max(best, 90);
      else if (alias.startsWith(word)) best = Math.max(best, 70);
    }
    if (nameWords[0] === word) best = Math.max(best, 100);
    else if (nameWords.includes(word)) best = Math.max(best, 80);
    else if (nameWords[0]?.startsWith(word)) best = Math.max(best, 85);
    else if (nameWords.some((w) => w.startsWith(word))) best = Math.max(best, 60);
    else if (word.length >= 3 && haystacks.some((h) => h.includes(word))) best = Math.max(best, 30);
    if (best === 0) return 0; // una palabra sin coincidencia descarta el producto
    total += best;
  }
  return total / words.length;
}

export interface ScoredProduct<T> {
  product: T;
  score: number;
}

/**
 * Productos que coinciden con `query`, de mejor a peor. En un empate manda el
 * orden en que llegó el catálogo (el POS lo ordena por "acceso rápido"), así
 * "papa" sugiere primero la papa blanca, la más vendida.
 */
export function searchScored<T extends Searchable>(products: readonly T[], query: string, limit = 24): ScoredProduct<T>[] {
  return products
    .map((product, index) => ({ product, score: matchScore(product, query), index }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(({ product, score }) => ({ product, score }));
}

export function searchProducts<T extends Searchable>(products: readonly T[], query: string, limit = 24): T[] {
  return searchScored(products, query, limit).map((entry) => entry.product);
}
