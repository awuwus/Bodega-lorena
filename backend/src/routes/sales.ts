import { Router } from 'express';
import { z } from 'zod';
import { buildTenderStats } from '@bodega/shared';
import { currentUser, requireRole } from '../lib/auth.ts';
import { conflict, intParam, notFound, parse } from '../lib/http.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import {
  cancelSale,
  checkout,
  discardDraft,
  listDrafts,
  loadSale,
  saveDraft,
  SALE_INCLUDE,
  serializeSale,
} from '../services/sales.ts';

const captureMethod = z.enum(['BARCODE', 'PLU_SCAN', 'BUTTON', 'SEARCH', 'SCALE', 'MANUAL_WEIGHT', 'BY_AMOUNT', 'PREPACK_LABEL']);

export const cartLine = z.object({
  productId: z.number().int().positive(),
  quantityMilli: z.number().int().min(0).max(9_999_999).default(0),
  amountCents: z.number().int().positive().max(1_000_000).optional(),
  captureMethod: captureMethod.default('BUTTON'),
});

const draftSchema = z.object({
  saleId: z.number().int().positive().optional(),
  customerId: z.number().int().positive().nullish(),
  label: z.string().trim().max(80).nullish(),
  notes: z.string().trim().max(300).nullish(),
  pickupAt: z.string().max(40).nullish(),
  items: z.array(cartLine).min(1, 'El carrito está vacío').max(80),
});

const checkoutSchema = z.object({
  saleId: z.number().int().positive().optional(),
  customerId: z.number().int().positive().nullish(),
  items: z.array(cartLine).min(1, 'El carrito está vacío').max(80),
  payments: z
    .array(
      z.object({
        method: z.enum(['CASH', 'YAPE', 'PLIN', 'FIADO']),
        amountCents: z.number().int().positive().max(10_000_000),
        tenderedCents: z.number().int().positive().max(10_000_000).optional(),
      }),
    )
    .min(1, 'Elige cómo va a pagar el cliente')
    .max(4),
  applyRounding: z.boolean().optional(),
});

export function salesRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const input = parse(checkoutSchema, req.body);
    res.status(201).json(await checkout(prisma, currentUser(req), input));
  });

  // ── Ventas en espera (F4)
  router.post('/pause', async (req, res) => {
    const input = parse(draftSchema, req.body);
    res.status(201).json(await saveDraft(prisma, currentUser(req), 'PAUSED', input));
  });

  router.get('/paused', async (_req, res) => {
    res.json(await listDrafts(prisma, 'PAUSED'));
  });

  router.get('/recent', async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const rows = await prisma.sale.findMany({
      where: { status: 'COMPLETED' },
      include: SALE_INCLUDE,
      orderBy: { completedAt: 'desc' },
      take: limit,
    });
    res.json(rows.map(serializeSale));
  });

  // Con cuánto suelen pagar en efectivo (solo conteos por costumbre): ordena las sugerencias del cobro.
  router.get('/tender-stats', async (_req, res) => {
    const rows = await prisma.$queryRaw<Array<{ total: string; tendered: string }>>`
      SELECT sp.amount::text AS total, sp."tenderedAmount"::text AS tendered
      FROM "SalePayment" sp
      JOIN "Sale" s ON s.id = sp."saleId"
      WHERE s.status = 'COMPLETED'
        AND sp.method = 'CASH'
        AND sp."tenderedAmount" IS NOT NULL
        AND s."completedAt" >= now() - interval '90 days'
        AND NOT EXISTS (SELECT 1 FROM "SalePayment" o WHERE o."saleId" = sp."saleId" AND o.id <> sp.id)
      ORDER BY s."completedAt" DESC
      LIMIT 3000`;
    const toCents = (v: string) => Math.round(Number(v) * 100);
    res.json(buildTenderStats(rows.map((r) => ({ totalCents: toCents(r.total), tenderedCents: toCents(r.tendered) }))));
  });

  router.get('/:id', async (req, res) => {
    res.json(await loadSale(prisma, intParam(req.params.id)));
  });

  // Descarta una venta en espera o un pedido (no borra: queda como CANCELLED).
  router.delete('/:id', async (req, res) => {
    await discardDraft(prisma, intParam(req.params.id));
    res.json({ ok: true });
  });

  router.post('/:id/cancel', requireRole('OWNER'), async (req, res) => {
    res.json(await cancelSale(prisma, intParam(req.params.id)));
  });

  return router;
}

export function ordersRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    res.json(await listDrafts(prisma, 'PREORDER'));
  });

  router.post('/', async (req, res) => {
    const input = parse(draftSchema, req.body);
    res.status(201).json(await saveDraft(prisma, currentUser(req), 'PREORDER', input));
  });

  router.put('/:id', async (req, res) => {
    const input = parse(draftSchema, { ...req.body, saleId: intParam(req.params.id) });
    res.json(await saveDraft(prisma, currentUser(req), 'PREORDER', input));
  });

  // Marca la bolsa como armada (o la devuelve a "por armar").
  router.post('/:id/prepared', async (req, res) => {
    const id = intParam(req.params.id);
    const { prepared } = parse(z.object({ prepared: z.boolean() }), req.body);
    const sale = await prisma.sale.findUnique({ where: { id } });
    if (!sale || sale.status !== 'PREORDER') throw conflict('Ese pedido ya no está pendiente');
    await prisma.sale.update({ where: { id }, data: { preparedAt: prepared ? new Date() : null } });
    res.json(await loadSale(prisma, id));
  });

  router.delete('/:id', async (req, res) => {
    await discardDraft(prisma, intParam(req.params.id));
    res.json({ ok: true });
  });

  return router;
}

export function paymentsRoutes(prisma: PrismaClient): Router {
  const router = Router();

  // Marca un pago Yape/Plin como verificado contra el historial del celular.
  router.patch('/:id/verify', async (req, res) => {
    const id = intParam(req.params.id);
    const { verified } = parse(z.object({ verified: z.boolean() }), req.body);
    const payment = await prisma.salePayment.findUnique({ where: { id } });
    if (!payment) throw notFound('El pago no existe');
    if (payment.method !== 'YAPE' && payment.method !== 'PLIN') throw conflict('Solo se verifican pagos Yape o Plin');
    await prisma.salePayment.update({
      where: { id },
      data: verified ? { verifiedAt: new Date(), verifiedById: currentUser(req).id } : { verifiedAt: null, verifiedById: null },
    });
    res.json({ ok: true });
  });

  return router;
}
