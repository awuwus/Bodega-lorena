/**
 * Autocompletar productos nuevos por código de barras con Open Food Facts.
 * Solo se envía el código (nada de la bodega). Si falla la red o no existe, devuelve null.
 * Se apaga con PRODUCT_LOOKUP=off (por ejemplo en las pruebas).
 */
import type { ProductSuggestion } from '@bodega/shared';
import { decodeImageDataUrl } from './images.ts';

const USER_AGENT = 'bodega-pos/1.0';
const TIMEOUT_MS = 6000;
const MAX_IMAGE_BYTES = 600 * 1024;
export const OFF_CREDIT = 'Foto del empaque: Open Food Facts (CC BY-SA 3.0)';

interface OffResponse {
  status?: number;
  product?: { product_name?: string; product_name_es?: string; brands?: string; brand_owner?: string; quantity?: string; image_front_url?: string };
}

async function fetchWithTimeout(url: string): Promise<Response> {
  return fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

/** Une marca + nombre + cantidad sin repetir la marca: "Gloria Leche evaporada 400 g". */
export function suggestionName(name: string, brand: string, quantity: string): string {
  const parts: string[] = [];
  const firstBrand = brand.split(',')[0]?.trim() ?? '';
  if (firstBrand && !name.toLowerCase().includes(firstBrand.toLowerCase())) parts.push(firstBrand);
  if (name) parts.push(name);
  if (quantity && !name.toLowerCase().includes(quantity.toLowerCase())) parts.push(quantity);
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

async function downloadImage(url: string): Promise<string | null> {
  if (!/^https:\/\/images\.openfoodfacts\.org\//.test(url)) return null;
  try {
    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_IMAGE_BYTES) return null;
    const mime = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0]!.trim();
    const dataUrl = `data:${mime === 'image/jpg' ? 'image/jpeg' : mime};base64,${bytes.toString('base64')}`;
    decodeImageDataUrl(dataUrl, MAX_IMAGE_BYTES); // valida que de verdad sea una imagen
    return dataUrl;
  } catch {
    return null;
  }
}

export async function lookupOpenFoodFacts(barcode: string): Promise<ProductSuggestion | null> {
  if (process.env.PRODUCT_LOOKUP === 'off') return null;
  try {
    const fields = 'product_name,product_name_es,brands,brand_owner,quantity,image_front_url';
    const res = await fetchWithTimeout(`https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=${fields}`);
    if (!res.ok) return null;
    const data = (await res.json()) as OffResponse;
    const p = data.product;
    if (data.status !== 1 || !p) return null;
    const rawName = (p.product_name_es || p.product_name || '').trim();
    const brand = (p.brands ?? '').trim();
    const quantity = (p.quantity ?? '').trim();
    const manufacturer = (p.brand_owner ?? '').split(',')[0]!.trim();
    if (!rawName && !brand) return null;
    const imageDataUrl = p.image_front_url ? await downloadImage(p.image_front_url) : null;
    return {
      name: suggestionName(rawName, brand, quantity),
      brand: (brand.split(',')[0] ?? '').trim() || null,
      manufacturer: manufacturer || null,
      quantity: quantity || null,
      imageDataUrl,
      imageCredit: imageDataUrl ? OFF_CREDIT : null,
    };
  } catch {
    return null;
  }
}
