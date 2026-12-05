import { Router } from 'express';
import { z } from 'zod';
import { currentUser } from '../lib/auth.ts';
import { intParam, parse } from '../lib/http.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { addMovement, cashSummary, closeCash, currentCash, listSessions, openCash } from '../services/cash.ts';

const openSchema = z.object({ openingCents: z.number().int().min(0).max(5_000_000) });
const movementSchema = z.object({
  type: z.enum(['IN', 'OUT']),
  amountCents: z.number().int().positive().max(5_000_000),
  reason: z.string().trim().min(2, 'Escribe el motivo').max(120),
});
const closeSchema = z.object({
  countedCents: z.number().int().min(0).max(50_000_000),
  notes: z.string().trim().max(300).nullish(),
});

export function cashRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/current', async (_req, res) => {
    res.json(await currentCash(prisma));
  });

  router.post('/open', async (req, res) => {
    const { openingCents } = parse(openSchema, req.body);
    res.status(201).json(await openCash(prisma, currentUser(req), openingCents));
  });

  router.post('/movements', async (req, res) => {
    res.status(201).json(await addMovement(prisma, currentUser(req), parse(movementSchema, req.body)));
  });

  router.post('/close', async (req, res) => {
    res.json(await closeCash(prisma, currentUser(req), parse(closeSchema, req.body)));
  });

  // Marca como verificados todos los Yape/Plin de la caja abierta.
  router.post('/verify-all', async (req, res) => {
    const open = await prisma.cashSession.findFirst({ where: { status: 'OPEN' }, orderBy: { id: 'desc' } });
    if (!open) return res.json({ verified: 0 });
    const result = await prisma.salePayment.updateMany({
      where: { method: { in: ['YAPE', 'PLIN'] }, verifiedAt: null, sale: { cashSessionId: open.id, status: 'COMPLETED' } },
      data: { verifiedAt: new Date(), verifiedById: currentUser(req).id },
    });
    res.json({ verified: result.count });
  });

  router.get('/sessions', async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 30, 120);
    res.json(await listSessions(prisma, limit));
  });

  router.get('/sessions/:id', async (req, res) => {
    res.json(await cashSummary(prisma, intParam(req.params.id)));
  });

  return router;
}
