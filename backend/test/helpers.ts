/**
 * Utilidades de las pruebas de integración: crean una base `bodega_test` aparte
 * (nunca tocan la base de la demo), le aplican las migraciones y el seed, y
 * levantan la API en un puerto libre.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { createApp } from '../src/app.ts';
import { createPrismaClient } from '../src/db.ts';
import { backendRoot, loadEnv } from '../src/env.ts';
import type { PrismaClient } from '../src/generated/prisma/client.ts';

const run = promisify(execFile);

export const ADMIN_PASSWORD = 'admin-prueba-123';
export const CASHIER_PASSWORD = 'caja-prueba-123';

export interface TestApp {
  prisma: PrismaClient;
  baseUrl: string;
  uploads: string;
  close(): Promise<void>;
}

/** Crea (si falta) la base de pruebas y devuelve su URL. */
async function ensureTestDatabase(): Promise<string> {
  loadEnv();
  const base = new URL(process.env.DATABASE_URL ?? '');
  const maintenance = new URL(base);
  maintenance.pathname = '/postgres';
  const test = new URL(base);
  test.pathname = '/bodega_test';

  const client = new pg.Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', ['bodega_test']);
    if (exists.rowCount === 0) await client.query('CREATE DATABASE bodega_test');
  } finally {
    await client.end();
  }
  return test.toString();
}

export async function startTestApp(): Promise<TestApp> {
  const url = await ensureTestDatabase();
  process.env.DATABASE_URL = url;
  const root = backendRoot();
  const env = { ...process.env, DATABASE_URL: url, SEED_ADMIN_PASSWORD: ADMIN_PASSWORD, SEED_CASHIER_PASSWORD: CASHIER_PASSWORD };
  const prismaCli = resolve(root, '../node_modules/prisma/build/index.js');

  await run(process.execPath, [prismaCli, 'migrate', 'deploy'], { cwd: root, env });
  await run(process.execPath, ['--import', 'tsx', 'prisma/seed.ts', '--force'], { cwd: root, env });

  const uploads = await mkdtemp(join(tmpdir(), 'bodega-uploads-'));
  process.env.UPLOADS_DIR = uploads;
  process.env.PRODUCT_LOOKUP = 'off'; // las pruebas no salen a internet
  const prisma = createPrismaClient();
  const app = createApp(prisma);
  const server: Server = await new Promise((done) => {
    const s = app.listen(0, '127.0.0.1', () => done(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No se pudo abrir el puerto de pruebas');

  return {
    prisma,
    baseUrl: `http://127.0.0.1:${address.port}`,
    uploads,
    async close() {
      await new Promise<void>((done) => server.close(() => done()));
      await prisma.$disconnect();
      await rm(uploads, { recursive: true, force: true });
    },
  };
}

export interface ApiResult<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export class Client {
  cookie = '';
  constructor(private readonly baseUrl: string) {}

  async request<T = any>(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { ...extraHeaders };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookie) headers.cookie = this.cookie;
    const res = await fetch(this.baseUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = res.headers.getSetCookie?.() ?? [];
    for (const line of setCookie) {
      const pair = line.split(';')[0] ?? '';
      if (pair.endsWith('=')) this.cookie = '';
      else this.cookie = pair;
    }
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // respuesta que no es JSON (p. ej. el texto del desafío de Meta)
    }
    return { status: res.status, body: parsed as T, headers: res.headers };
  }

  get = <T = any>(path: string) => this.request<T>('GET', path);
  post = <T = any>(path: string, body?: unknown) => this.request<T>('POST', path, body ?? {});
  patch = <T = any>(path: string, body?: unknown) => this.request<T>('PATCH', path, body ?? {});
  put = <T = any>(path: string, body?: unknown) => this.request<T>('PUT', path, body ?? {});
  delete = <T = any>(path: string) => this.request<T>('DELETE', path);

  async login(username: string, password: string): Promise<ApiResult> {
    return this.post('/api/auth/login', { username, password });
  }
}
