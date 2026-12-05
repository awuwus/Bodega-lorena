import { Router } from 'express';
import { z } from 'zod';
import {
  clearLoginFailures,
  clearSessionCookie,
  createSession,
  currentUser,
  destroySession,
  loginThrottle,
  MAX_ATTEMPTS_PER_USER,
  recordLoginFailure,
  requireAuth,
  setSessionCookie,
} from '../lib/auth.ts';
import { badRequest, HttpError, parse, unauthorized } from '../lib/http.ts';
import { hashPassword, verifyPassword } from '../lib/password.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';

// Hash de relleno: así tardamos igual aunque el usuario no exista (no se filtra qué usuarios hay).
const dummyHash = await hashPassword('relleno-para-igualar-tiempos');

const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1).max(60),
  password: z.string().min(1).max(200),
});

const passwordSchema = z.object({
  current: z.string().min(1).max(200),
  next: z.string().min(8, 'La contraseña nueva debe tener al menos 8 caracteres').max(200),
});

export function authRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.post('/login', async (req, res) => {
    const { username, password } = parse(loginSchema, req.body);
    const key = `${req.ip ?? 'ip'}|${username}`;
    const userKey = `user|${username}`;
    const throttle = loginThrottle(key);
    const userThrottle = loginThrottle(userKey, MAX_ATTEMPTS_PER_USER);
    if (throttle.blocked || userThrottle.blocked) {
      const minutes = Math.max(throttle.retryInMinutes, userThrottle.retryInMinutes);
      throw new HttpError(429, `Demasiados intentos. Espera ${minutes} min e intenta de nuevo`, 'TOO_MANY_ATTEMPTS');
    }

    const user = await prisma.user.findUnique({ where: { username } });
    const ok = await verifyPassword(password, user?.passwordHash ?? dummyHash);
    if (!user || !user.isActive || !ok) {
      recordLoginFailure(key);
      recordLoginFailure(userKey);
      throw unauthorized('Usuario o contraseña incorrectos');
    }
    clearLoginFailures(key);
    clearLoginFailures(userKey);

    const token = await createSession(prisma, user.id, req.headers['user-agent']);
    setSessionCookie(req, res, token);
    res.json({ user: { id: user.id, name: user.name, username: user.username, role: user.role } });
  });

  router.post('/logout', async (req, res) => {
    await destroySession(prisma, req.sessionId);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: currentUser(req) });
  });

  router.post('/password', requireAuth, async (req, res) => {
    const { current, next } = parse(passwordSchema, req.body);
    const me = currentUser(req);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: me.id } });
    if (!(await verifyPassword(current, user.passwordHash))) throw badRequest('La contraseña actual no es correcta');
    await prisma.user.update({ where: { id: me.id }, data: { passwordHash: await hashPassword(next) } });
    // Cierra las demás sesiones de este usuario (por si alguien más había entrado).
    await prisma.authSession.deleteMany({ where: { userId: me.id, NOT: { id: req.sessionId } } });
    res.json({ ok: true });
  });

  return router;
}
