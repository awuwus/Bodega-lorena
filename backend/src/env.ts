import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let cachedRoot: string | undefined;

/**
 * Carpeta del paquete @bodega/backend. Se busca subiendo desde este archivo
 * hasta encontrar su package.json, para que funcione igual en desarrollo
 * (src/) y en producción (dist/server.js empaquetado).
 */
export function backendRoot(): string {
  if (cachedRoot) return cachedRoot;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const pkg = resolve(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        if ((JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string }).name === '@bodega/backend') {
          cachedRoot = dir;
          return dir;
        }
      } catch {
        // package.json ilegible: se sigue subiendo
      }
    }
    dir = dirname(dir);
  }
  throw new Error('No se encontró la carpeta del backend (package.json de @bodega/backend)');
}

/**
 * Carga backend/.env con la función nativa de Node (sin dependencias).
 * Las variables ya definidas en el sistema tienen prioridad.
 */
export function loadEnv(): void {
  const file = resolve(backendRoot(), '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Copia backend/.env.example como backend/.env`);
  }
  return value;
}
