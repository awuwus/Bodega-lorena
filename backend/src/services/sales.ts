/**
 * Ventas: cálculo de precios, cobro atómico, ventas en espera y pedidos.
 *
 * Regla de oro: el servidor NUNCA confía en los precios ni en los totales
 * que manda la pantalla. Recalcula todo con los precios vigentes de la base.
 */
import {
  applyRounding,
  centsToDecimal,
  formatSoles,
  lineSubtotalCents,
  milliToDecimal,
  unitsForAmount,
  weightForAmountMilli,
  type ApiSale,
  type CartLineInput,
  type CaptureMethod,
  type CheckoutInput,
  type CheckoutResponse,
  type DraftInput,
  type PaymentInput,
} from '@bodega/shared';
import { Prisma, type PrismaClient, type StoreSettings } from '../generated/prisma/client.ts';
import type { AuthUser } from '../lib/auth.ts';
import { badRequest, conflict, notFound } from '../lib/http.ts';
import { cents, iso, milli } from '../lib/units.ts';
import type { ProductRow } from './catalog.ts';

type Tx = Prisma.TransactionClient;

export const SALE_INCLUDE = {
  items: { include: { product: { select: { imageUrl: true, icon: true } } }, orderBy: { id: 'asc' } },
  payments: { orderBy: { id: 'asc' } },
  customer: { select: { id: true, name: true, phone: true } },
  user: { select: { name: true } },
} satisfies Prisma.SaleInclude;

type SaleRow = Prisma.SaleGetPayload<{ include: typeof SALE_INCLUDE }>;

export function serializeSale(s: SaleRow): ApiSale {
  return {
    id: s.id,
    ticketNumber: s.ticketNumber,
    status: s.status,
    origin: s.origin,
    label: s.label,
    notes: s.notes,
    customer: s.customer,
    pickupAt: iso(s.pickupAt),
    preparedAt: iso(s.preparedAt),
    subtotalCents: cents(s.subtotal),
    roundingCents: cents(s.roundingAdjustment),
    totalCents: cents(s.total),
    createdAt: s.createdAt.toISOString(),
    completedAt: iso(s.completedAt),
    cashier: s.user?.name ?? null,
    items: s.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      name: i.productNameSnapshot,
      saleType: i.saleTypeSnapshot,
      quantityMilli: milli(i.quantity),
      unitPriceCents: cents(i.unitPriceSnapshot),
      subtotalCents: cents(i.subtotal),
      captureMethod: i.captureMethod,
      imageUrl: i.product.imageUrl,
      icon: i.product.icon,
    })),
    payments: s.payments.map((p) => ({
      id: p.id,
      method: p.method,
      amountCents: cents(p.amount),
      tenderedCents: p.tenderedAmount === null ? null : cents(p.tenderedAmount),
      changeCents: p.changeAmount === null ? null : cents(p.changeAmount),
      verified: p.verifiedAt !== null,
    })),
  };
}

export async function loadSale(db: PrismaClient | Tx, id: number): Promise<ApiSale> {
  const sale = await db.sale.findUnique({ where: { id }, include: SALE_INCLUDE });
  if (!sale) throw notFound('La venta no existe');
  return serializeSale(sale);
}

export async function getSettings(db: PrismaClient | Tx): Promise<StoreSettings> {
  const existing = await db.storeSettings.findUnique({ where: { id: 1 } });
  return existing ?? db.storeSettings.create({ data: { id: 1 } });
}

// ───────────────────────────── Precios ─────────────────────────────

export interface PricedLine {
  product: ProductRow;
  quantityMilli: number;
  subtotalCents: number;
  captureMethod: CaptureMethod;
}

const MAX_LINES = 80;

/** Calcula cada línea con el precio de la base. Lanza errores claros en español. */
export async function priceLines(db: PrismaClient | Tx, items: CartLineInput[]): Promise<PricedLine[]> {
  if (items.length === 0) throw badRequest('El carrito está vacío');
  if (items.length > MAX_LINES) throw badRequest(`Máximo ${MAX_LINES} productos por venta`);

  const ids = [...new Set(items.map((i) => i.productId))];
  const products = await db.product.findMany({ where: { id: { in: ids } }, include: { packComponents: true } });
  const byId = new Map(products.map((p) => [p.id, p]));

  return items.map((item) => {
    const product = byId.get(item.productId);
    if (!product) throw badRequest(`El producto #${item.productId} no existe`);
    if (!product.isActive) throw badRequest(`"${product.name}" está desactivado`);
    const price = cents(product.price);
    if (price <= 0) throw badRequest(`"${product.name}" no tiene precio: actualízalo en Inventario`);

    if (item.amountCents !== undefined) {
      if (!Number.isInteger(item.amountCents) || item.amountCents <= 0) throw badRequest('El monto debe ser mayor a cero');
      if (product.saleType === 'WEIGHT') {
        const quantityMilli = weightForAmountMilli(item.amountCents, price);
        if (quantityMilli <= 0) throw badRequest(`S/ ${(item.amountCents / 100).toFixed(2)} no alcanza para "${product.name}"`);
        return { product, quantityMilli, subtotalCents: item.amountCents, captureMethod: item.captureMethod };
      }
      if (product.saleType === 'UNIT' && product.sellByAmount) {
        const units = unitsForAmount(item.amountCents, price);
        if (units < 1) throw badRequest(`S/ ${(item.amountCents / 100).toFixed(2)} no alcanza para una unidad de "${product.name}"`);
        return { product, quantityMilli: units * 1000, subtotalCents: units * price, captureMethod: item.captureMethod };
      }
      throw badRequest(`"${product.name}" no se vende por monto`);
    }

    if (!Number.isInteger(item.quantityMilli) || item.quantityMilli <= 0 || item.quantityMilli > 9_999_999) {
      throw badRequest(`Cantidad inválida para "${product.name}"`);
    }
    if (product.saleType !== 'WEIGHT' && item.quantityMilli % 1000 !== 0) {
      throw badRequest(`"${product.name}" se vende por unidades enteras`);
    }
    const subtotalCents = lineSubtotalCents(item.quantityMilli, price);
    if (subtotalCents <= 0) throw badRequest(`El peso de "${product.name}" es demasiado pequeño para cobrarse`);
    return { product, quantityMilli: item.quantityMilli, subtotalCents, captureMethod: item.captureMethod };
  });
}

export function computeTotals(lines: PricedLine[], settings: StoreSettings, applyRoundingFlag?: boolean) {
  const subtotalCents = lines.reduce((sum, l) => sum + l.subtotalCents, 0);
  const rounding =
    settings.roundingEnabled && applyRoundingFlag !== false
      ? applyRounding(subtotalCents, cents(settings.roundingStep) || 10, settings.roundingMode)
      : { totalCents: subtotalCents, adjustmentCents: 0 };
  return { subtotalCents, totalCents: rounding.totalCents, roundingCents: rounding.adjustmentCents };
}

function itemsData(lines: PricedLine[]) {
  return lines.map((l) => ({
    productId: l.product.id,
    productNameSnapshot: l.product.name,
    saleTypeSnapshot: l.product.saleType,
    quantity: milliToDecimal(l.quantityMilli),
    unitPriceSnapshot: centsToDecimal(cents(l.product.price)),
    unitCostSnapshot: centsToDecimal(cents(l.product.costPrice)),
    subtotal: centsToDecimal(l.subtotalCents),
    captureMethod: l.captureMethod,
  }));
}

// ───────────────────────────── Stock ─────────────────────────────

/** Cuánto stock (en milésimas) consume cada producto físico: los packs descuentan sus ingredientes. */
function stockUsage(lines: Array<{ product: ProductRow; quantityMilli: number }>): Map<number, number> {
  const usage = new Map<number, number>();
  const add = (id: number, amountMilli: number) => usage.set(id, (usage.get(id) ?? 0) + amountMilli);
  for (const { product, quantityMilli } of lines) {
    if (product.saleType === 'PACK') {
      for (const c of product.packComponents) add(c.productId, Math.round((milli(c.quantity) * quantityMilli) / 1000));
    } else {
      add(product.id, quantityMilli);
    }
  }
  return usage;
}

/** Mueve el stock solo de los productos que lo controlan (lo del mercado que no se registra queda igual). */
async function moveStock(tx: Tx, usage: Map<number, number>, direction: 'out' | 'in'): Promise<number[]> {
  for (const [productId, amountMilli] of usage) {
    await tx.product.updateMany({
      where: { id: productId, trackStock: true },
      data: { stockQuantity: { [direction === 'out' ? 'decrement' : 'increment']: milliToDecimal(amountMilli) } },
    });
  }
  return [...usage.keys()];
}

async function lowStockAfter(tx: Tx, productIds: number[]): Promise<CheckoutResponse['lowStock']> {
  if (productIds.length === 0) return [];
  const rows = await tx.$queryRaw<Array<{ id: number; name: string; stock: string; min: string }>>`
    SELECT id, name, "stockQuantity"::text AS stock, "minStockAlert"::text AS min
    FROM "Product"
    WHERE id IN (${Prisma.join(productIds)}) AND "saleType" <> 'PACK' AND "trackStock"
      AND ("stockQuantity" < 0 OR ("minStockAlert" > 0 AND "stockQuantity" <= "minStockAlert"))`;
  return rows.map((r) => ({ productId: r.id, name: r.name, stock: Number(r.stock), minStock: Number(r.min) }));
}

// ───────────────────────────── Borradores (espera / pedidos) ─────────────────────────────

async function assertCustomer(tx: Tx, customerId: number | null | undefined): Promise<void> {
  if (!customerId) return;
  const customer = await tx.customer.findUnique({ where: { id: customerId } });
  if (!customer || !customer.isActive) throw badRequest('El casero no existe');
}

/** Guarda una venta en espera (PAUSED) o un pedido por recoger (PREORDER). */
export async function saveDraft(
  prisma: PrismaClient,
  user: AuthUser,
  status: 'PAUSED' | 'PREORDER',
  input: DraftInput,
): Promise<ApiSale> {
  return prisma.$transaction(async (tx) => {
    const settings = await getSettings(tx);
    const lines = await priceLines(tx, input.items);
    const totals = computeTotals(lines, settings);
    await assertCustomer(tx, input.customerId);

    const pickupAt = input.pickupAt ? new Date(input.pickupAt) : null;
    if (pickupAt && Number.isNaN(pickupAt.getTime())) throw badRequest('La hora de recojo no es válida');

    const common = {
      customerId: input.customerId ?? null,
      label: input.label?.trim() || null,
      notes: input.notes?.trim() || null,
      pickupAt,
      subtotal: centsToDecimal(totals.subtotalCents),
      roundingAdjustment: centsToDecimal(totals.roundingCents),
      total: centsToDecimal(totals.totalCents),
    };

    if (input.saleId) {
      const existing = await tx.sale.findUnique({ where: { id: input.saleId } });
      if (!existing || (existing.status !== 'PAUSED' && existing.status !== 'PREORDER')) {
        throw conflict('Esa venta ya no está en espera');
      }
      await tx.saleItem.deleteMany({ where: { saleId: existing.id } });
      await tx.sale.update({
        where: { id: existing.id },
        data: { ...common, status, items: { create: itemsData(lines) } },
      });
      return loadSale(tx, existing.id);
    }

    const created = await tx.sale.create({
      data: {
        ...common,
        status,
        origin: status === 'PREORDER' ? 'WHATSAPP' : 'COUNTER',
        userId: user.id,
        items: { create: itemsData(lines) },
      },
    });
    return loadSale(tx, created.id);
  });
}

export async function listDrafts(prisma: PrismaClient, status: 'PAUSED' | 'PREORDER'): Promise<ApiSale[]> {
  const rows = await prisma.sale.findMany({
    where: { status },
    include: SALE_INCLUDE,
    orderBy: status === 'PREORDER' ? [{ pickupAt: 'asc' }, { createdAt: 'asc' }] : { createdAt: 'asc' },
  });
  return rows.map(serializeSale);
}

export async function discardDraft(prisma: PrismaClient, id: number): Promise<void> {
  const sale = await prisma.sale.findUnique({ where: { id } });
  if (!sale || (sale.status !== 'PAUSED' && sale.status !== 'PREORDER')) throw conflict('Esa venta ya no está en espera');
  await prisma.sale.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
}

// ───────────────────────────── Cobro ─────────────────────────────

interface CheckedPayment {
  method: PaymentInput['method'];
  amountCents: number;
  tenderedCents: number | null;
  changeCents: number | null;
}

function checkPayments(payments: PaymentInput[], totalCents: number): CheckedPayment[] {
  if (payments.length === 0) throw badRequest('Elige cómo va a pagar el cliente');
  const checked = payments.map((p): CheckedPayment => {
    if (!Number.isInteger(p.amountCents) || p.amountCents <= 0) throw badRequest('Cada pago debe ser mayor a cero');
    if (p.method !== 'CASH') return { method: p.method, amountCents: p.amountCents, tenderedCents: null, changeCents: null };
    const tendered = p.tenderedCents ?? p.amountCents;
    if (tendered < p.amountCents) {
      throw badRequest(`El efectivo entregado (${formatSoles(tendered)}) no alcanza para ${formatSoles(p.amountCents)}`);
    }
    return { method: 'CASH', amountCents: p.amountCents, tenderedCents: tendered, changeCents: tendered - p.amountCents };
  });
  const paid = checked.reduce((sum, p) => sum + p.amountCents, 0);
  if (paid !== totalCents) {
    throw badRequest(`Los pagos suman ${formatSoles(paid)} pero el total es ${formatSoles(totalCents)}`, 'PAYMENT_MISMATCH');
  }
  return checked;
}

export async function checkout(prisma: PrismaClient, user: AuthUser, input: CheckoutInput): Promise<CheckoutResponse> {
  return prisma.$transaction(async (tx) => {
    const session = await tx.cashSession.findFirst({ where: { status: 'OPEN' }, orderBy: { id: 'desc' } });
    if (!session) throw conflict('Abre la caja antes de vender', 'NO_CASH_SESSION');

    const settings = await getSettings(tx);
    const lines = await priceLines(tx, input.items);
    const totals = computeTotals(lines, settings, input.applyRounding);
    if (totals.totalCents <= 0) throw badRequest('El total debe ser mayor a cero');
    const payments = checkPayments(input.payments, totals.totalCents);

    // Fiado: bloquea la fila del casero para que dos cobros a la vez no pasen el límite.
    const fiadoCents = payments.filter((p) => p.method === 'FIADO').reduce((sum, p) => sum + p.amountCents, 0);
    if (fiadoCents > 0) {
      if (!input.customerId) throw badRequest('Elige a qué casero se le fía', 'FIADO_NEEDS_CUSTOMER');
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${input.customerId} FOR UPDATE`;
      const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
      if (!customer || !customer.isActive) throw badRequest('El casero no existe');
      const limit = cents(customer.creditLimit);
      const debt = cents(customer.currentDebt);
      if (debt + fiadoCents > limit) {
        throw conflict(
          `${customer.name} debe ${formatSoles(debt)} y su límite es ${formatSoles(limit)}: no se le puede fiar ${formatSoles(fiadoCents)} más`,
          'CREDIT_LIMIT',
        );
      }
    } else {
      await assertCustomer(tx, input.customerId);
    }

    // Venta en espera o pedido que se cobra ahora: se reemplazan sus ítems por los de la pantalla.
    let existingId: number | null = null;
    if (input.saleId) {
      const existing = await tx.sale.findUnique({ where: { id: input.saleId } });
      if (!existing || (existing.status !== 'PAUSED' && existing.status !== 'PREORDER')) {
        throw conflict('Esa venta ya fue cobrada o cancelada');
      }
      await tx.saleItem.deleteMany({ where: { saleId: existing.id } });
      existingId = existing.id;
    }

    // Correlativo sin huecos: el UPDATE bloquea la fila hasta terminar la transacción.
    const counter = await tx.counter.upsert({
      where: { key: 'ticket' },
      create: { key: 'ticket', value: 1 },
      update: { value: { increment: 1 } },
    });

    const now = new Date();
    const saleData = {
      ticketNumber: counter.value,
      cashSessionId: session.id,
      customerId: input.customerId ?? null,
      userId: user.id,
      status: 'COMPLETED' as const,
      subtotal: centsToDecimal(totals.subtotalCents),
      roundingAdjustment: centsToDecimal(totals.roundingCents),
      total: centsToDecimal(totals.totalCents),
      completedAt: now,
      items: { create: itemsData(lines) },
      payments: {
        create: payments.map((p) => ({
          method: p.method,
          amount: centsToDecimal(p.amountCents),
          tenderedAmount: p.tenderedCents === null ? null : centsToDecimal(p.tenderedCents),
          changeAmount: p.changeCents === null ? null : centsToDecimal(p.changeCents),
        })),
      },
    };
    const sale = existingId
      ? await tx.sale.update({ where: { id: existingId }, data: saleData })
      : await tx.sale.create({ data: { ...saleData, origin: 'COUNTER' } });

    if (fiadoCents > 0 && input.customerId) {
      await tx.customer.update({
        where: { id: input.customerId },
        data: { currentDebt: { increment: centsToDecimal(fiadoCents) } },
      });
    }

    const touched = await moveStock(tx, stockUsage(lines), 'out');
    const lowStock = await lowStockAfter(tx, touched);
    return { sale: await loadSale(tx, sale.id), lowStock };
  });
}

// ───────────────────────────── Anular ─────────────────────────────

/** Anula una venta cobrada: devuelve el stock y la deuda del fiado. Solo con la caja de esa venta abierta. */
export async function cancelSale(prisma: PrismaClient, id: number): Promise<ApiSale> {
  return prisma.$transaction(async (tx) => {
    const sale = await tx.sale.findUnique({
      where: { id },
      include: { items: true, payments: true, cashSession: true },
    });
    if (!sale) throw notFound('La venta no existe');
    if (sale.status !== 'COMPLETED') throw conflict('Solo se pueden anular ventas cobradas');
    if (sale.cashSession?.status !== 'OPEN') {
      throw conflict('La caja de esa venta ya fue cerrada: no se puede anular. Registra la devolución como un movimiento de caja.');
    }

    const products = await tx.product.findMany({
      where: { id: { in: [...new Set(sale.items.map((i) => i.productId))] } },
      include: { packComponents: true },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const usage = stockUsage(
      sale.items.flatMap((i) => {
        const product = byId.get(i.productId);
        return product ? [{ product, quantityMilli: milli(i.quantity) }] : [];
      }),
    );
    await moveStock(tx, usage, 'in');

    const fiado = sale.payments.filter((p) => p.method === 'FIADO').reduce((sum, p) => sum + cents(p.amount), 0);
    if (fiado > 0 && sale.customerId) {
      const customer = await tx.customer.findUnique({ where: { id: sale.customerId } });
      const newDebt = Math.max(0, cents(customer?.currentDebt) - fiado);
      await tx.customer.update({ where: { id: sale.customerId }, data: { currentDebt: centsToDecimal(newDebt) } });
    }

    await tx.sale.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    return loadSale(tx, id);
  });
}

