import { createHash, randomBytes } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Role } from '@bodega/shared';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { forbidden, HttpError, unauthorized } from './http.ts';

export const COOKIE_NAME = 'bodega_sid';
const SESSION_DAYS = 7;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const TOUCH_EVERY_MS = 5 * 60 * 1000;
/**
 * Inactividad máxima por rol. La dueña: 30 min (si entra en la PC del mostrador y se va,
 * el cajero no se queda con sus permisos). El cajero: un turno (12 h).
 * La pantalla además cierra la sesión de la dueña tras 30 min sin tocarla (frontend/src/lib/idle.ts),
 * porque las consultas automáticas mantienen viva la sesión mientras la pestaña esté abierta.
 */
export const IDLE_LIMIT_MS: Record<Role, number> = { OWNER: 30 * 60 * 1000, CASHIER: 12 * 60 * 60 * 1000 };

export interface AuthUser {
  id: number;
  name: string;
  username: string;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
    sessionId?: string;
    rawBody?: Buffer;
  }
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}

export async function createSession(prisma: PrismaClient, userId: number, userAgent: string | undefined): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await prisma.authSession.create({
    data: {
      id: hashToken(token),
      userId,
      expiresAt: new Date(Date.now() + SESSION_MS),
      userAgent: userAgent?.slice(0, 200) ?? null,
    },
  });
  // Limpieza de sesiones vencidas (barata: hay índice por expiresAt).
  void prisma.authSession.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
  return token;
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 24 * 60 * 60}`,
  ];
  if (req.secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (req.secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

/** Carga el usuario de la cookie (si hay) y renueva la sesión de forma perezosa. */
export function loadUser(prisma: PrismaClient): RequestHandler {
  return async (req, _res, next) => {
    try {
      const token = readCookie(req, COOKIE_NAME);
      if (token) {
        const id = hashToken(token);
        const session = await prisma.authSession.findUnique({ where: { id }, include: { user: true } });
        const idle = session ? Date.now() - session.lastSeenAt.getTime() > IDLE_LIMIT_MS[session.user.role] : false;
        if (session && idle) {
          // Sesión abandonada: se borra y hay que volver a ingresar.
          await prisma.authSession.deleteMany({ where: { id } });
        } else if (session && session.expiresAt > new Date() && session.user.isActive) {
          req.user = {
            id: session.user.id,
            name: session.user.name,
            username: session.user.username,
            role: session.user.role,
          };
          req.sessionId = id;
          if (Date.now() - session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
            void prisma.authSession
              .update({ where: { id }, data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + SESSION_MS) } })
              .catch(() => undefined);
          }
        }
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(unauthorized());
  next();
}

export function requireRole(role: Role): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (role === 'OWNER' && req.user.role !== 'OWNER') return next(forbidden('Solo la dueña puede hacer esto'));
    next();
  };
}

export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export async function destroySession(prisma: PrismaClient, sessionId: string | undefined): Promise<void> {
  if (sessionId) await prisma.authSession.deleteMany({ where: { id: sessionId } });
}

/**
 * Protección básica contra CSRF para peticiones que cambian datos:
 * si el navegador manda `Origin`, debe ser el mismo sitio que sirve la API.
 * (Además la cookie es SameSite=Lax.)
 */
export function sameOriginOnly(req: Request, _res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // El webhook de WhatsApp lo llama Meta (sin Origin de navegador) y se autentica con firma.
  if (req.path.startsWith('/api/whatsapp/webhook')) return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  try {
    const host = req.headers['x-forwarded-host']?.toString().split(',')[0]?.trim() ?? req.headers.host;
    if (new URL(origin).host === host) return next();
  } catch {
    // origin mal formado: se rechaza abajo
  }
  next(new HttpError(403, 'Origen no permitido', 'BAD_ORIGIN'));
}

// ───────────────────── Límite de intentos de inicio de sesión ─────────────────────

const WINDOW_MS = 15 * 60 * 1000;
/** Por equipo (IP) y usuario. */
export const MAX_ATTEMPTS = 5;
/** Por usuario, venga de donde venga: frena a quien prueba claves desde muchas IPs. */
export const MAX_ATTEMPTS_PER_USER = 20;
const attempts = new Map<string, { count: number; resetAt: number }>();

export function loginThrottle(key: string, max = MAX_ATTEMPTS): { blocked: boolean; retryInMinutes: number } {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) return { blocked: false, retryInMinutes: 0 };
  return { blocked: entry.count >= max, retryInMinutes: Math.ceil((entry.resetAt - now) / 60_000) };
}

export function recordLoginFailure(key: string): void {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  else entry.count += 1;
  if (attempts.size > 5000) for (const [k, v] of attempts) if (v.resetAt < now) attempts.delete(k);
}

export function clearLoginFailures(key: string): void {
  attempts.delete(key);
}
