import { Router } from 'express';
import { z } from 'zod';
import { centsToDecimal, formatSoles, lineSubtotalCents, milliToDecimal, toMilli } from '@bodega/shared';
import { requireRole } from '../lib/auth.ts';
import { badRequest, conflict, notFound, parse } from '../lib/http.ts';
import { cents, iso, qty } from '../lib/units.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';

const stockEntrySchema = z.object({
  supplier: z.string().trim().max(80).nullish(),
  notes: z.string().trim().max(300).nullish(),
  paidFromCash: z.boolean().optional(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantity: z.number().positive('La cantidad debe ser mayor a cero').max(100_000),
        unitCostCents: z.number().int().min(0).max(1_000_000),
        newPriceCents: z.number().int().min(0).max(1_000_000).optional(),
      }),
    )
    .min(1, 'Agrega al menos un producto')
    .max(100),
});

const wasteSchema = z.object({
  productId: z.number().int().positive(),
  quantity: z.number().positive('La cantidad debe ser mayor a cero').max(100_000),
  reason: z.string().trim().min(2, 'Escribe el motivo').max(120),
});

export function inventoryRoutes(prisma: PrismaClient): Router {
  const router = Router();

  // ── Compras / reposición de mercadería
  router.get('/stock-entries', async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const rows = await prisma.stockEntry.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { items: { include: { product: { select: { name: true, saleType: true } } } }, user: { select: { name: true } } },
    });
    res.json(
      rows.map((e) => ({
        id: e.id,
        supplier: e.supplier,
        notes: e.notes,
        totalCents: cents(e.totalCost),
        paidFromCash: e.paidFromCash,
        createdAt: e.createdAt.toISOString(),
        userName: e.user?.name ?? null,
        items: e.items.map((i) => ({
          productId: i.productId,
          name: i.product.name,
          saleType: i.product.saleType,
          quantity: qty(i.quantity),
          unitCostCents: cents(i.unitCost),
          subtotalCents: cents(i.subtotal),
        })),
      })),
    );
  });

  router.post('/stock-entries', async (req, res) => {
    const input = parse(stockEntrySchema, req.body);
    // Solo la dueña puede cambiar precios de venta desde una compra.
    const user = req.user;
    if (input.items.some((i) => i.newPriceCents !== undefined) && user?.role !== 'OWNER') {
      throw badRequest('Solo la dueña puede cambiar precios de venta');
    }
    const entry = await prisma.$transaction(async (tx) => {
      const session = input.paidFromCash ? await tx.cashSession.findFirst({ where: { status: 'OPEN' }, orderBy: { id: 'desc' } }) : null;
      if (input.paidFromCash && !session) throw conflict('Abre la caja para pagar la compra con el dinero de la caja', 'NO_CASH_SESSION');

      const ids = [...new Set(input.items.map((i) => i.productId))];
      const products = await tx.product.findMany({ where: { id: { in: ids } } });
      const byId = new Map(products.map((p) => [p.id, p]));

      let totalCents = 0;
      const itemsData = input.items.map((item) => {
        const product = byId.get(item.productId);
        if (!product) throw badRequest(`El producto #${item.productId} no existe`);
        if (product.saleType === 'PACK') throw badRequest(`"${product.name}" es un pack: compra sus ingredientes`);
        if (product.saleType === 'UNIT' && !Number.isInteger(item.quantity)) {
          throw badRequest(`"${product.name}" se compra por unidades enteras`);
        }
        const quantityMilli = toMilli(item.quantity);
        const subtotal = lineSubtotalCents(quantityMilli, item.unitCostCents);
        totalCents += subtotal;
        return { product, item, quantityMilli, subtotal };
      });

      const created = await tx.stockEntry.create({
        data: {
          supplier: input.supplier?.trim() || null,
          notes: input.notes?.trim() || null,
          totalCost: centsToDecimal(totalCents),
          paidFromCash: Boolean(session),
          cashSessionId: session?.id ?? null,
          userId: user?.id ?? null,
          items: {
            create: itemsData.map(({ product, item, quantityMilli, subtotal }) => ({
              productId: product.id,
              quantity: milliToDecimal(quantityMilli),
              unitCost: centsToDecimal(item.unitCostCents),
              subtotal: centsToDecimal(subtotal),
              previousCost: centsToDecimal(cents(product.costPrice)),
            })),
          },
        },
      });

      for (const { product, item, quantityMilli } of itemsData) {
        const oldCost = cents(product.costPrice);
        const oldPrice = cents(product.price);
        const newPrice = item.newPriceCents ?? oldPrice;
        await tx.product.update({
          where: { id: product.id },
          data: {
            // Lo que no controla stock solo actualiza el costo (así la ganancia sale bien).
            ...(product.trackStock && { stockQuantity: { increment: milliToDecimal(quantityMilli) } }),
            costPrice: centsToDecimal(item.unitCostCents),
            ...(item.newPriceCents !== undefined && { price: centsToDecimal(newPrice) }),
          },
        });
        if (item.unitCostCents !== oldCost || newPrice !== oldPrice) {
          await tx.priceHistory.create({
            data: {
              productId: product.id,
              oldCost: centsToDecimal(oldCost),
              newCost: centsToDecimal(item.unitCostCents),
              oldPrice: centsToDecimal(oldPrice),
              newPrice: centsToDecimal(newPrice),
              source: 'STOCK_ENTRY',
            },
          });
        }
      }

      if (session && totalCents > 0) {
        await tx.cashMovement.create({
          data: {
            cashSessionId: session.id,
            type: 'OUT',
            amount: centsToDecimal(totalCents),
            reason: `Compra${input.supplier ? `: ${input.supplier.trim()}` : ''} (${formatSoles(totalCents)})`,
          },
        });
      }
      return created;
    });
    res.status(201).json({ id: entry.id, totalCents: cents(entry.totalCost), createdAt: iso(entry.createdAt) });
  });

  // ── Merma (frutas y verduras malogradas, productos vencidos)
  router.get('/waste', async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 30, 200);
    const rows = await prisma.wasteRecord.findMany({
      orderBy: { recordedAt: 'desc' },
      take: limit,
      include: { product: { select: { name: true, saleType: true, imageUrl: true, icon: true } }, user: { select: { name: true } } },
    });
    res.json(
      rows.map((w) => ({
        id: w.id,
        productId: w.productId,
        name: w.product.name,
        saleType: w.product.saleType,
        imageUrl: w.product.imageUrl,
        icon: w.product.icon,
        quantity: qty(w.quantity),
        lossCents: cents(w.estimatedCostLoss),
        reason: w.reason,
        recordedAt: w.recordedAt.toISOString(),
        userName: w.user?.name ?? null,
      })),
    );
  });

  router.post('/waste', async (req, res) => {
    const input = parse(wasteSchema, req.body);
    const record = await prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({ where: { id: input.productId } });
      if (!product) throw notFound('El producto no existe');
      if (product.saleType === 'PACK') throw badRequest('Un pack no tiene stock propio: registra la merma de sus ingredientes');
      if (product.saleType === 'UNIT' && !Number.isInteger(input.quantity)) throw badRequest(`"${product.name}" se cuenta en unidades enteras`);
      const quantityMilli = toMilli(input.quantity);
      const loss = lineSubtotalCents(quantityMilli, cents(product.costPrice));
      // La pérdida se registra siempre; el stock solo baja si el producto lo controla.
      if (product.trackStock) {
        await tx.product.update({ where: { id: product.id }, data: { stockQuantity: { decrement: milliToDecimal(quantityMilli) } } });
      }
      return tx.wasteRecord.create({
        data: {
          productId: product.id,
          quantity: milliToDecimal(quantityMilli),
          estimatedCostLoss: centsToDecimal(loss),
          reason: input.reason,
          userId: req.user?.id ?? null,
        },
      });
    });
    res.status(201).json({ id: record.id, lossCents: cents(record.estimatedCostLoss) });
  });

  // Ajuste manual de stock (conteo físico): solo la dueña.
  router.post('/stock-adjust', requireRole('OWNER'), async (req, res) => {
    const input = parse(z.object({ productId: z.number().int().positive(), stock: z.number().min(0).max(1_000_000) }), req.body);
    const product = await prisma.product.findUnique({ where: { id: input.productId } });
    if (!product) throw notFound('El producto no existe');
    if (!product.trackStock) throw badRequest('Este producto no controla stock: actívalo en su ficha');
    await prisma.product.update({ where: { id: product.id }, data: { stockQuantity: milliToDecimal(toMilli(input.stock)) } });
    res.json({ ok: true });
  });

  return router;
}
