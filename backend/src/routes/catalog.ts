import { Router } from 'express';
import { z } from 'zod';
import {
  centsToDecimal,
  milliToDecimal,
  pluBarcode,
  toMilli,
  type ApiPaymentQr,
  type ApiSettings,
  type CatalogResponse,
  type ProductLookupResponse,
} from '@bodega/shared';
import { currentUser, requireRole } from '../lib/auth.ts';
import { badRequest, intParam, notFound, parse } from '../lib/http.ts';
import { decodeImageDataUrl, deleteUploadedImage, saveProductImage } from '../lib/images.ts';
import { lookupOpenFoodFacts } from '../lib/product-lookup.ts';
import { cents } from '../lib/units.ts';
import type { Prisma, PrismaClient } from '../generated/prisma/client.ts';
import { serializeCategory, serializePaymentQr, serializeProduct, serializeSettings } from '../services/catalog.ts';
import { getSettings } from '../services/sales.ts';

const PRODUCT_ORDER = [{ isQuickAccess: 'desc' }, { quickAccessOrder: 'asc' }, { name: 'asc' }] satisfies Prisma.ProductOrderByWithRelationInput[];

const money = z.number().int().min(0).max(100_000_00);
const quantity = z.number().min(0).max(1_000_000);

const productSchema = z.object({
  name: z.string().trim().min(1, 'Escribe el nombre').max(120),
  barcode: z.string().trim().max(40).nullish().transform((v) => v || null),
  pluCode: z.number().int().min(1).max(99_999).nullish(),
  categoryId: z.number().int().positive(),
  saleType: z.enum(['UNIT', 'WEIGHT', 'PACK']),
  priceCents: money,
  costCents: money,
  stock: quantity.optional(),
  minStock: quantity.optional(),
  trackStock: z.boolean().optional(),
  isQuickAccess: z.boolean().optional(),
  quickAccessOrder: z.number().int().min(0).max(9999).optional(),
  sellByAmount: z.boolean().optional(),
  icon: z.string().trim().max(8).nullish().transform((v) => v || null),
  brand: z.string().trim().max(80).nullish().transform((v) => v || null),
  manufacturer: z.string().trim().max(80).nullish().transform((v) => v || null),
  aliases: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  isActive: z.boolean().optional(),
  components: z.array(z.object({ productId: z.number().int().positive(), quantity: z.number().positive().max(100_000) })).max(20).optional(),
});

const categorySchema = z.object({
  name: z.string().trim().min(1, 'Escribe el nombre de la categoría').max(40),
  defaultSaleType: z.enum(['UNIT', 'WEIGHT']),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color inválido'),
});

const priceChangesSchema = z.object({
  changes: z
    .array(z.object({ id: z.number().int().positive(), costCents: money.optional(), priceCents: money.optional() }))
    .min(1, 'No hay cambios para guardar')
    .max(500),
});

const settingsSchema = z
  .object({
    storeName: z.string().trim().min(1).max(80),
    address: z.string().trim().max(160).nullable(),
    phone: z.string().trim().max(30).nullable(),
    ruc: z.string().trim().max(20).nullable(),
    ticketFooter: z.string().trim().max(160).nullable(),
    ticketWidthMm: z.union([z.literal(58), z.literal(80)]),
    printTicketByDefault: z.boolean(),
    roundingEnabled: z.boolean(),
    roundingMode: z.enum(['DOWN', 'NEAREST']),
    roundingStepCents: z.number().int().min(1).max(100),
    beepEnabled: z.boolean(),
    scaleAutoAdd: z.boolean(),
    scaleStableMs: z.number().int().min(200).max(5000),
    scaleMinWeightKg: z.number().min(0).max(5),
    bagTareKg: z.number().min(0).max(2),
    prepackPrefix: z.string().regex(/^2\d$/, 'El prefijo debe ir de 20 a 29'),
    yapePhone: z.string().trim().max(30).nullable(),
    plinPhone: z.string().trim().max(30).nullable(),
  } satisfies Record<keyof ApiSettings, z.ZodType>)
  .partial();

const qrSchema = z
  .object({
    yapePhone: z.string().trim().max(30).nullable(),
    plinPhone: z.string().trim().max(30).nullable(),
    yapeQrImage: z.string().max(600_000).nullable(),
    plinQrImage: z.string().max(600_000).nullable(),
  } satisfies Record<keyof ApiPaymentQr, z.ZodType>)
  .partial();

export function catalogRoutes(prisma: PrismaClient): Router {
  const router = Router();

  // ── Catálogo completo para el POS (una sola petición, se guarda en memoria del navegador)
  router.get('/catalog', async (req, res) => {
    const role = currentUser(req).role;
    const [categories, products, settings, sales] = await Promise.all([
      prisma.category.findMany({ orderBy: { sortOrder: 'asc' } }),
      prisma.product.findMany({ where: { isActive: true }, include: { packComponents: true }, orderBy: PRODUCT_ORDER }),
      getSettings(prisma),
      productSalesLast30Days(prisma),
    ]);
    const active = new Set(products.map((p) => p.id));
    const sold = sales.filter((s) => active.has(s.productId));
    const body: CatalogResponse = {
      categories: categories.map(serializeCategory),
      products: products.map((p) => serializeProduct(p, role)),
      settings: serializeSettings(settings),
      topSellers: [...sold].sort((a, b) => b.tickets - a.tickets || b.lastSoldAt.getTime() - a.lastSoldAt.getTime()).map(({ productId, tickets }) => ({ productId, tickets })),
      recent: [...sold].sort((a, b) => b.lastSoldAt.getTime() - a.lastSoldAt.getTime()).slice(0, 18).map((s) => s.productId),
    };
    res.json(body);
  });

  // ── Ajustes
  router.get('/settings', async (_req, res) => {
    res.json(serializeSettings(await getSettings(prisma)));
  });

  router.patch('/settings', requireRole('OWNER'), async (req, res) => {
    const input = parse(settingsSchema, req.body);
    const { roundingStepCents, scaleMinWeightKg, bagTareKg, ...rest } = input;
    await getSettings(prisma);
    const updated = await prisma.storeSettings.update({
      where: { id: 1 },
      data: {
        ...rest,
        ...(roundingStepCents !== undefined && { roundingStep: centsToDecimal(roundingStepCents) }),
        ...(scaleMinWeightKg !== undefined && { scaleMinWeightKg: milliToDecimal(toMilli(scaleMinWeightKg)) }),
        ...(bagTareKg !== undefined && { bagTareKg: milliToDecimal(toMilli(bagTareKg)) }),
      },
    });
    res.json(serializeSettings(updated));
  });

  router.get('/settings/payment-qr', async (_req, res) => {
    res.json(serializePaymentQr(await getSettings(prisma)));
  });

  router.put('/settings/payment-qr', requireRole('OWNER'), async (req, res) => {
    const input = parse(qrSchema, req.body);
    for (const image of [input.yapeQrImage, input.plinQrImage]) {
      if (image) decodeImageDataUrl(image, 400 * 1024);
    }
    await getSettings(prisma);
    const updated = await prisma.storeSettings.update({ where: { id: 1 }, data: input });
    res.json(serializePaymentQr(updated));
  });

  // ── Categorías
  router.post('/categories', requireRole('OWNER'), async (req, res) => {
    const input = parse(categorySchema, req.body);
    const category = await prisma.$transaction(async (tx) => {
      const same = await tx.category.findFirst({ where: { name: { equals: input.name, mode: 'insensitive' } } });
      if (same) throw badRequest('Ya existe una categoría con ese nombre');
      const max = await tx.category.aggregate({ _max: { sortOrder: true } });
      return tx.category.create({ data: { ...input, color: input.color.toLowerCase(), sortOrder: (max._max.sortOrder ?? 0) + 1 } });
    });
    res.status(201).json(serializeCategory(category));
  });

  // ── Productos
  router.get('/products', async (req, res) => {
    const role = currentUser(req).role;
    const where = req.query.all === '1' && role === 'OWNER' ? {} : { isActive: true };
    const products = await prisma.product.findMany({ where, include: { packComponents: true }, orderBy: PRODUCT_ORDER });
    res.json(products.map((p) => serializeProduct(p, role)));
  });

  router.post('/products', requireRole('OWNER'), async (req, res) => {
    const input = parse(productSchema, req.body);
    const product = await prisma.$transaction(async (tx) => {
      await assertCategory(tx, input.categoryId);
      let pluCode = input.pluCode ?? null;
      if (input.saleType === 'WEIGHT' && !pluCode) {
        const max = await tx.product.aggregate({ _max: { pluCode: true } });
        pluCode = (max._max.pluCode ?? 0) + 1;
      }
      const barcode = input.barcode ?? (input.saleType === 'WEIGHT' && pluCode ? pluBarcode(pluCode) : null);
      return tx.product.create({
        data: {
          name: input.name,
          barcode,
          pluCode: input.saleType === 'WEIGHT' ? pluCode : null,
          categoryId: input.categoryId,
          saleType: input.saleType,
          price: centsToDecimal(input.priceCents),
          costPrice: centsToDecimal(input.costCents),
          stockQuantity: milliToDecimal(toMilli(input.stock ?? 0)),
          minStockAlert: milliToDecimal(toMilli(input.minStock ?? 0)),
          // Lo que se pesa viene del mercado y no se registra: por defecto no se controla.
          trackStock: input.trackStock ?? input.saleType !== 'WEIGHT',
          isQuickAccess: input.isQuickAccess ?? false,
          quickAccessOrder: input.quickAccessOrder ?? 0,
          sellByAmount: input.sellByAmount ?? false,
          icon: input.icon,
          brand: input.brand,
          manufacturer: input.manufacturer,
          aliases: input.aliases ?? [],
          isActive: input.isActive ?? true,
          ...(input.saleType === 'PACK' && input.components?.length
            ? { packComponents: { create: input.components.map((c) => ({ productId: c.productId, quantity: milliToDecimal(toMilli(c.quantity)) })) } }
            : {}),
        },
        include: { packComponents: true },
      });
    });
    res.status(201).json(serializeProduct(product, 'OWNER'));
  });

  // Edición masiva de precios (/precios-rapidos): guarda todo junto y deja historial.
  router.patch('/products/prices', requireRole('OWNER'), async (req, res) => {
    const { changes } = parse(priceChangesSchema, req.body);
    const updated = await prisma.$transaction(async (tx) => {
      let count = 0;
      for (const change of changes) {
        const product = await tx.product.findUnique({ where: { id: change.id } });
        if (!product) throw notFound(`El producto #${change.id} no existe`);
        const oldCost = cents(product.costPrice);
        const oldPrice = cents(product.price);
        const newCost = change.costCents ?? oldCost;
        const newPrice = change.priceCents ?? oldPrice;
        if (newCost === oldCost && newPrice === oldPrice) continue;
        await tx.product.update({ where: { id: product.id }, data: { costPrice: centsToDecimal(newCost), price: centsToDecimal(newPrice) } });
        await tx.priceHistory.create({
          data: {
            productId: product.id,
            oldCost: centsToDecimal(oldCost),
            newCost: centsToDecimal(newCost),
            oldPrice: centsToDecimal(oldPrice),
            newPrice: centsToDecimal(newPrice),
            source: 'BULK_EDIT',
          },
        });
        count += 1;
      }
      return count;
    });
    res.json({ updated });
  });

  router.patch('/products/:id', requireRole('OWNER'), async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(productSchema.partial(), req.body);
    const updated = await prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({ where: { id } });
      if (!product) throw notFound('El producto no existe');
      if (input.categoryId) await assertCategory(tx, input.categoryId);

      const newPrice = input.priceCents ?? cents(product.price);
      const newCost = input.costCents ?? cents(product.costPrice);
      if (newPrice !== cents(product.price) || newCost !== cents(product.costPrice)) {
        await tx.priceHistory.create({
          data: {
            productId: id,
            oldCost: centsToDecimal(cents(product.costPrice)),
            newCost: centsToDecimal(newCost),
            oldPrice: centsToDecimal(cents(product.price)),
            newPrice: centsToDecimal(newPrice),
            source: 'PRODUCT_FORM',
          },
        });
      }
      if (input.components && (input.saleType ?? product.saleType) === 'PACK') {
        await tx.packComponent.deleteMany({ where: { packId: id } });
        await tx.packComponent.createMany({
          data: input.components.map((c) => ({ packId: id, productId: c.productId, quantity: milliToDecimal(toMilli(c.quantity)) })),
        });
      }
      return tx.product.update({
        where: { id },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          ...(input.barcode !== undefined && { barcode: input.barcode }),
          ...(input.pluCode !== undefined && { pluCode: input.pluCode }),
          ...(input.categoryId !== undefined && { categoryId: input.categoryId }),
          ...(input.saleType !== undefined && { saleType: input.saleType }),
          price: centsToDecimal(newPrice),
          costPrice: centsToDecimal(newCost),
          ...(input.stock !== undefined && { stockQuantity: milliToDecimal(toMilli(input.stock)) }),
          ...(input.minStock !== undefined && { minStockAlert: milliToDecimal(toMilli(input.minStock)) }),
          ...(input.trackStock !== undefined && { trackStock: input.trackStock }),
          ...(input.isQuickAccess !== undefined && { isQuickAccess: input.isQuickAccess }),
          ...(input.quickAccessOrder !== undefined && { quickAccessOrder: input.quickAccessOrder }),
          ...(input.sellByAmount !== undefined && { sellByAmount: input.sellByAmount }),
          ...(input.icon !== undefined && { icon: input.icon }),
          ...(input.brand !== undefined && { brand: input.brand }),
          ...(input.manufacturer !== undefined && { manufacturer: input.manufacturer }),
          ...(input.aliases !== undefined && { aliases: input.aliases }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
        },
        include: { packComponents: true },
      });
    });
    res.json(serializeProduct(updated, 'OWNER'));
  });

  // "Eliminar" = desactivar: las ventas pasadas siguen mostrando el producto.
  router.delete('/products/:id', requireRole('OWNER'), async (req, res) => {
    const id = intParam(req.params.id);
    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) throw notFound('El producto no existe');
    await prisma.product.update({ where: { id }, data: { isActive: false, isQuickAccess: false } });
    res.json({ ok: true });
  });

  // Registro con lector: ¿ya existe este código? Si no, sugerencia de Open Food Facts.
  router.get('/products/lookup/:barcode', requireRole('OWNER'), async (req, res) => {
    const barcode = String(req.params.barcode ?? '').trim();
    if (!/^\d{6,14}$/.test(barcode)) throw badRequest('El código de barras debe tener de 6 a 14 dígitos');
    const existing = await prisma.product.findFirst({ where: { barcode }, include: { packComponents: true } });
    const body: ProductLookupResponse = existing
      ? { barcode, existing: serializeProduct(existing, 'OWNER'), suggestion: null }
      : { barcode, existing: null, suggestion: await lookupOpenFoodFacts(barcode) };
    res.json(body);
  });

  router.post('/products/:id/image', requireRole('OWNER'), async (req, res) => {
    const id = intParam(req.params.id);
    const { dataUrl, credit } = parse(
      z.object({ dataUrl: z.string().max(1_200_000), credit: z.string().trim().min(1).max(120).optional() }),
      req.body,
    );
    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) throw notFound('El producto no existe');
    const imageUrl = await saveProductImage(id, dataUrl);
    const updated = await prisma.product.update({
      where: { id },
      data: { imageUrl, imageCredit: credit ?? 'Foto propia de la bodega' },
      include: { packComponents: true },
    });
    await deleteUploadedImage(product.imageUrl);
    res.json(serializeProduct(updated, 'OWNER'));
  });

  router.get('/products/:id/price-history', requireRole('OWNER'), async (req, res) => {
    const id = intParam(req.params.id);
    const rows = await prisma.priceHistory.findMany({ where: { productId: id }, orderBy: { changedAt: 'desc' }, take: 50 });
    res.json(
      rows.map((r) => ({
        id: r.id,
        changedAt: r.changedAt.toISOString(),
        oldCostCents: cents(r.oldCost),
        newCostCents: cents(r.newCost),
        oldPriceCents: cents(r.oldPrice),
        newPriceCents: cents(r.newPrice),
        source: r.source,
      })),
    );
  });

  return router;
}

/** Cuántas ventas tuvo cada producto en los últimos 30 días y cuándo se vendió por última vez. */
async function productSalesLast30Days(prisma: PrismaClient): Promise<Array<{ productId: number; tickets: number; lastSoldAt: Date }>> {
  return prisma.$queryRaw<Array<{ productId: number; tickets: number; lastSoldAt: Date }>>`
    SELECT i."productId" AS "productId", count(DISTINCT s.id)::int AS tickets, max(s."completedAt") AS "lastSoldAt"
    FROM "SaleItem" i JOIN "Sale" s ON s.id = i."saleId"
    WHERE s.status = 'COMPLETED' AND s."completedAt" >= now() - interval '30 days'
    GROUP BY i."productId"`;
}

async function assertCategory(tx: Prisma.TransactionClient, id: number): Promise<void> {
  const category = await tx.category.findUnique({ where: { id } });
  if (!category) throw badRequest('La categoría no existe');
}

