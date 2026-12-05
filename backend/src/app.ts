import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { backendRoot } from './env.ts';
import { loadUser, requireAuth, requireRole, sameOriginOnly } from './lib/auth.ts';
import { errorHandler } from './lib/http.ts';
import { uploadsDir } from './lib/images.ts';
import type { PrismaClient } from './generated/prisma/client.ts';
import { authRoutes } from './routes/auth.ts';
import { backupRoutes } from './routes/backup.ts';
import { cashRoutes } from './routes/cash.ts';
import { catalogRoutes } from './routes/catalog.ts';
import { customersRoutes } from './routes/customers.ts';
import { inventoryRoutes } from './routes/inventory.ts';
import { reportsRoutes } from './routes/reports.ts';
import { ordersRoutes, paymentsRoutes, salesRoutes } from './routes/sales.ts';
import { usersRoutes } from './routes/users.ts';
import { whatsappRoutes, whatsappWebhookRoutes } from './routes/whatsapp.ts';

function frontendDist(): string | null {
  const candidates = [process.env.FRONTEND_DIST, resolve(backendRoot(), '../frontend/dist')];
  for (const dir of candidates) {
    if (dir && existsSync(join(dir, 'index.html'))) return resolve(dir);
  }
  return null;
}

export function createApp(prisma: PrismaClient): Express {
  z.config(z.locales.es()); // mensajes de validación en español

  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || true);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          // React usa atributos style="" (por ejemplo el color de cada categoría).
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  // Se guarda el cuerpo original solo para el webhook de WhatsApp: la firma se calcula sobre esos bytes.
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        if ((req as Request).originalUrl.startsWith('/api/whatsapp/webhook')) (req as Request).rawBody = buf;
      },
    }),
  );
  app.use(sameOriginOnly);
  app.use(loadUser(prisma));

  // ── Rutas públicas
  app.get('/api/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true });
  });
  app.use('/api/auth', authRoutes(prisma));
  app.use('/api/whatsapp', whatsappWebhookRoutes(prisma));

  // ── Todo lo demás exige sesión
  app.use('/api', requireAuth);
  app.use('/api', catalogRoutes(prisma));
  app.use('/api/sales', salesRoutes(prisma));
  app.use('/api/orders', ordersRoutes(prisma));
  app.use('/api/payments', paymentsRoutes(prisma));
  app.use('/api/cash', cashRoutes(prisma));
  app.use('/api/customers', customersRoutes(prisma));
  app.use('/api/whatsapp', whatsappRoutes(prisma));
  app.use('/api', inventoryRoutes(prisma));
  app.use('/api/reports', requireRole('OWNER'), reportsRoutes(prisma));
  app.use('/api/users', requireRole('OWNER'), usersRoutes(prisma));
  app.use('/api/backup', requireRole('OWNER'), backupRoutes());
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Esa ruta no existe', code: 'NOT_FOUND' });
  });

  // ── Archivos: fotos subidas y pantallas compiladas
  app.use('/uploads', express.static(uploadsDir(), { maxAge: '1d', fallthrough: false, index: false }));

  const dist = frontendDist();
  if (dist) {
    app.use(
      express.static(dist, {
        index: false,
        setHeaders: (res, path) => {
          // Los archivos de /assets llevan hash en el nombre: se pueden guardar para siempre.
          if (path.includes(`${join(dist, 'assets')}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
    );
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(dist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
