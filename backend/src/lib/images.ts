import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { backendRoot } from '../env.ts';
import { badRequest } from './http.ts';

export function uploadsDir(): string {
  return resolve(process.env.UPLOADS_DIR || join(backendRoot(), 'uploads'));
}

type ImageKind = { ext: 'png' | 'jpg' | 'webp'; mime: string };

/** Detecta el tipo REAL de imagen por sus primeros bytes (no por lo que diga el navegador). */
function sniff(bytes: Buffer): ImageKind | null {
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (bytes.length > 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export interface DecodedImage {
  bytes: Buffer;
  kind: ImageKind;
}

export function decodeImageDataUrl(dataUrl: string, maxBytes: number): DecodedImage {
  const match = /^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match?.[1]) throw badRequest('La imagen debe ser PNG, JPG o WebP');
  const bytes = Buffer.from(match[1], 'base64');
  if (bytes.length > maxBytes) throw badRequest(`La imagen pesa demasiado (máximo ${Math.round(maxBytes / 1024)} KB)`);
  const kind = sniff(bytes);
  if (!kind) throw badRequest('El archivo no es una imagen válida');
  return { bytes, kind };
}

/** Guarda la foto de un producto y devuelve la URL pública (/uploads/products/...). */
export async function saveProductImage(productId: number, dataUrl: string): Promise<string> {
  const { bytes, kind } = decodeImageDataUrl(dataUrl, 700 * 1024);
  const dir = join(uploadsDir(), 'products');
  await mkdir(dir, { recursive: true });
  const name = `${productId}-${Date.now()}.${kind.ext}`;
  await writeFile(join(dir, name), bytes);
  return `/uploads/products/${name}`;
}

/** Borra una foto subida antes (solo si está dentro de la carpeta de uploads). */
export async function deleteUploadedImage(publicUrl: string | null | undefined): Promise<void> {
  if (!publicUrl?.startsWith('/uploads/products/')) return;
  const root = join(uploadsDir(), 'products') + sep;
  const target = resolve(join(uploadsDir(), publicUrl.replace(/^\/uploads\//, '')));
  if (!target.startsWith(root)) return;
  await unlink(target).catch(() => undefined);
}
