import { Router } from 'express';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { reportSummary, resolveRange } from '../services/reports.ts';

export function reportsRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/summary', async (req, res) => {
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const range = resolveRange(from, to);
    res.json(await reportSummary(prisma, range.from, range.to));
  });

  return router;
}
