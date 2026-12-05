/**
 * Historia de 30 días de una bodega: ventas con pico a primera hora, pagos
 * en efectivo / Yape / Plin / fiado, una caja cerrada por día con pequeñas
 * diferencias, compras al mayorista y merma. Es REPRODUCIBLE: el generador
 * usa una semilla fija, así que todos ven los mismos números.
 *
 * Hoy deja la caja abierta desde las 6:00 con las ventas que "ya pasaron".
 */
import {
  DEMO_PRICE_CHANGES,
  applyRounding,
  centsToDecimal,
  lineSubtotalCents,
  milliToDecimal,
  toCents,
  unitsForAmount,
  weightForAmountMilli,
} from '@bodega/shared';
import { addDaysToKey, limaDateKey, limaInstant, weekdayOfKey } from '../src/lib/lima.ts';
import type { ItemCaptureMethod, PaymentMethod, PrismaClient, SaleType } from '../src/generated/prisma/client.ts';

export interface SeedProduct {
  id: number;
  slug: string;
  name: string;
  saleType: SaleType;
  priceCents: number;
  costCents: number;
  plu?: number;
}

export interface SeedCustomer {
  id: number;
  name: string;
  limitCents: number;
}

export interface HistoryInput {
  prisma: PrismaClient;
  products: Map<string, SeedProduct>;
  customers: SeedCustomer[];
  cashierId: number;
  adminId: number;
  now?: Date;
  days?: number;
}

export interface HistoryResult {
  debts: Map<number, number>;
  lastTicket: number;
  sales: number;
  sessions: number;
  todaySessionId: number;
}

// ───────────────────────────── Azar con semilla ─────────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;
const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)] as T;
const int = (rng: Rng, min: number, max: number): number => min + Math.floor(rng() * (max - min + 1));

function weighted<T>(rng: Rng, entries: ReadonlyArray<readonly [T, number]>): T {
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let r = rng() * total;
  for (const [item, weight] of entries) {
    r -= weight;
    if (r < 0) return item;
  }
  return entries[entries.length - 1]![0];
}

// ───────────────────────────── Parámetros del negocio ─────────────────────────────

/** Qué tanto se vende cada producto (peso relativo). */
const POPULARITY: Record<string, number> = {
  'pan-frances': 14, 'papa-blanca': 10, 'cebolla-roja': 9, 'tomate-italiano': 9, huevos: 9,
  'leche-gloria': 8, limon: 7, 'inca-kola': 4, 'agua-san-luis': 4, zanahoria: 4, 'papa-amarilla': 4,
  'arroz-costeno': 4, ajo: 3, choclo: 3, 'platano-de-seda': 3, mandarina: 3, 'manzana-israel': 3,
  'palta-fuerte': 3, 'aceite-primor': 3, 'azucar-rubia': 3, 'fideos-don-vittorio': 3,
  'galleta-soda-field': 3, 'chocolate-sublime': 3, camote: 2, 'aji-amarillo': 2, 'atun-filete': 2,
  'coca-cola-15l': 2, 'yogurt-gloria': 2, 'arroz-suelto': 2, 'pack-sopa': 2, 'pack-aderezo': 2,
  papaya: 1, 'detergente-bolivar': 1, 'papel-higienico-suave': 1, 'mantequilla-gloria': 1,
  'sal-emsal': 1, 'frijol-canario': 1, lentejas: 1, 'pack-ensalada': 1,
};

/** Clientes por hora: pico fuerte de 6 a 9 a. m. y un segundo repunte al anochecer. */
const HOUR_WEIGHTS: ReadonlyArray<readonly [number, number]> = [
  [6, 12], [7, 20], [8, 18], [9, 10], [10, 6], [11, 5], [12, 7], [13, 6],
  [14, 4], [15, 3], [16, 4], [17, 7], [18, 9], [19, 8], [20, 5],
];

const ITEMS_PER_SALE: ReadonlyArray<readonly [number, number]> = [
  [1, 25], [2, 30], [3, 22], [4, 13], [5, 7], [6, 3],
];

const WASTE_REASONS = ['Malogrado / golpeado', 'Demasiado madura', 'Se pasó de fecha', 'Se brotó', 'Aplastado en el transporte'];

interface Line {
  product: SeedProduct;
  priceCents: number;
  costCents: number;
  quantityMilli: number;
  subtotalCents: number;
  method: ItemCaptureMethod;
}

/** Precio/costo vigente ese día: los 5 productos que cambiaron hace 3 días tenían otro valor antes. */
function priceOn(product: SeedProduct, daysAgo: number): { price: number; cost: number } {
  const change = DEMO_PRICE_CHANGES.find((c) => c.name === product.name);
  if (change && daysAgo > 3) return { price: toCents(change.oldPrice), cost: toCents(change.oldCost) };
  return { price: product.priceCents, cost: product.costCents };
}

function makeLine(rng: Rng, product: SeedProduct, daysAgo: number): Line {
  const { price, cost } = priceOn(product, daysAgo);
  const base = { product, priceCents: price, costCents: cost };

  if (product.saleType === 'PACK') {
    return { ...base, quantityMilli: 1000, subtotalCents: price, method: 'BUTTON' };
  }

  if (product.saleType === 'WEIGHT') {
    const small = product.slug === 'ajo' || product.slug === 'aji-amarillo';
    if (rng() < 0.4) {
      const amountCents = pick(rng, small ? [100, 100, 200] : [100, 100, 200, 200, 300, 500]);
      return {
        ...base,
        quantityMilli: weightForAmountMilli(amountCents, price),
        subtotalCents: amountCents,
        method: 'BY_AMOUNT',
      };
    }
    const grains = ['frijol-canario', 'lentejas', 'arroz-suelto'].includes(product.slug);
    const kg = pick(rng, small ? [0.1, 0.25] : grains ? [0.25, 0.5, 1] : [0.25, 0.5, 0.5, 0.75, 1, 1, 1.5, 2]);
    const quantityMilli = Math.round(kg * 1000);
    const r = rng();
    const method: ItemCaptureMethod =
      r < 0.5 ? 'SCALE' : r < 0.7 ? 'MANUAL_WEIGHT' : r < 0.85 ? 'PLU_SCAN' : (kg === 0.5 || kg === 1) ? 'PREPACK_LABEL' : 'SCALE';
    return { ...base, quantityMilli, subtotalCents: lineSubtotalCents(quantityMilli, price), method };
  }

  // UNIT
  if (product.slug === 'pan-frances' || product.slug === 'huevos') {
    if (rng() < 0.5) {
      const amountCents = pick(rng, [100, 200, 200, 300, 400]);
      const units = Math.max(1, unitsForAmount(amountCents, price));
      return { ...base, quantityMilli: units * 1000, subtotalCents: units * price, method: 'BY_AMOUNT' };
    }
    const units = product.slug === 'pan-frances' ? pick(rng, [5, 6, 8, 10]) : pick(rng, [3, 4, 6, 6, 10, 12]);
    return { ...base, quantityMilli: units * 1000, subtotalCents: units * price, method: 'BUTTON' };
  }
  const units = weighted(rng, [[1, 80], [2, 15], [3, 5]] as const);
  const r = rng();
  const method: ItemCaptureMethod = r < 0.7 ? 'BARCODE' : r < 0.9 ? 'BUTTON' : 'SEARCH';
  return { ...base, quantityMilli: units * 1000, subtotalCents: units * price, method };
}

function buildSaleLines(rng: Rng, popularity: Array<readonly [SeedProduct, number]>, daysAgo: number): Line[] {
  const count = weighted(rng, ITEMS_PER_SALE);
  const chosen = new Set<string>();
  const lines: Line[] = [];
  for (let i = 0; i < count; i++) {
    const product = weighted(rng, popularity);
    if (chosen.has(product.slug)) continue;
    chosen.add(product.slug);
    lines.push(makeLine(rng, product, daysAgo));
  }
  return lines;
}

interface PaymentPlan {
  method: PaymentMethod;
  amountCents: number;
  tenderedCents?: number;
}

export async function seedHistory(input: HistoryInput): Promise<HistoryResult> {
  const { prisma, products, customers, cashierId, adminId } = input;
  const now = input.now ?? new Date();
  const days = input.days ?? 30;
  const rng = mulberry32(20_261_202);

  const catalog = [...products.values()];
  const popularity = catalog.map((p) => [p, POPULARITY[p.slug] ?? 1] as const);
  const produce = catalog.filter((p) => p.saleType === 'WEIGHT');
  const groceries = catalog.filter((p) => p.saleType === 'UNIT');

  const debts = new Map<number, number>(customers.map((c) => [c.id, 0]));
  let ticket = 0;
  let totalSales = 0;
  let totalSessions = 0;
  let todaySessionId = 0;
  const todayKey = limaDateKey(now);

  for (let daysAgo = days; daysAgo >= 0; daysAgo--) {
    const isToday = daysAgo === 0;
    const dayKey = addDaysToKey(todayKey, -daysAgo);
    const weekday = weekdayOfKey(dayKey);

    // ── Compras al mayorista (cada 3 días) y reposición de abarrotes (cada semana)
    if (daysAgo % 3 === 0 && !isToday) {
      const picked = [...produce].sort(() => rng() - 0.5).slice(0, int(rng, 4, 6));
      const items = picked.map((p) => {
        const qty = int(rng, 5, 20);
        const unitCost = priceOn(p, daysAgo).cost;
        return { product: p, qty, unitCost, subtotal: lineSubtotalCents(qty * 1000, unitCost) };
      });
      await prisma.stockEntry.create({
        data: {
          supplier: 'Mercado mayorista',
          notes: 'Compra de frescos',
          totalCost: centsToDecimal(items.reduce((s, i) => s + i.subtotal, 0)),
          createdAt: limaInstant(daysAgo, 5 * 60 + 10, now),
          items: {
            create: items.map((i) => ({
              productId: i.product.id,
              quantity: milliToDecimal(i.qty * 1000),
              unitCost: centsToDecimal(i.unitCost),
              previousCost: centsToDecimal(i.unitCost),
              subtotal: centsToDecimal(i.subtotal),
            })),
          },
        },
      });
    }
    if (daysAgo % 7 === 2) {
      const picked = [...groceries].sort(() => rng() - 0.5).slice(0, 6);
      const items = picked.map((p) => {
        const qty = int(rng, 6, 24);
        return { product: p, qty, unitCost: p.costCents, subtotal: qty * p.costCents };
      });
      await prisma.stockEntry.create({
        data: {
          supplier: 'Distribuidora Lima Norte',
          notes: 'Reposición de abarrotes',
          totalCost: centsToDecimal(items.reduce((s, i) => s + i.subtotal, 0)),
          createdAt: limaInstant(daysAgo, 16 * 60 + 30, now),
          items: {
            create: items.map((i) => ({
              productId: i.product.id,
              quantity: milliToDecimal(i.qty * 1000),
              unitCost: centsToDecimal(i.unitCost),
              previousCost: centsToDecimal(i.unitCost),
              subtotal: centsToDecimal(i.subtotal),
            })),
          },
        },
      });
    }

    // ── Caja del día
    const openedAt = isToday
      ? new Date(Math.min(limaInstant(0, 6 * 60, now).getTime(), now.getTime() - 60_000))
      : limaInstant(daysAgo, 6 * 60, now);
    const openingCents = pick(rng, [8000, 10_000, 10_000, 12_000, 15_000]);
    const session = await prisma.cashSession.create({
      data: {
        openedAt,
        openingAmount: centsToDecimal(openingCents),
        status: 'OPEN',
        openedById: cashierId,
      },
    });
    totalSessions += 1;
    if (isToday) todaySessionId = session.id;

    // ── Ventas del día
    const baseCount = 38 + Math.floor(rng() * 30);
    const salesToday = Math.round(baseCount * (weekday === 0 ? 0.8 : weekday === 6 ? 1.1 : 1));
    const closeAt = limaInstant(daysAgo, 21 * 60, now);
    const salesData: Array<{ ticketNumber: number; data: Record<string, unknown>; lines: Line[]; payments: PaymentPlan[]; at: Date }> = [];
    let cashSalesCents = 0;

    const times: Date[] = [];
    for (let i = 0; i < salesToday; i++) {
      const hour = weighted(rng, HOUR_WEIGHTS);
      times.push(limaInstant(daysAgo, hour * 60 + int(rng, 0, 59), now));
    }
    times.sort((a, b) => a.getTime() - b.getTime());

    for (const at of times) {
      if (isToday && at.getTime() > now.getTime() - 120_000) continue; // todavía no ocurrió
      const lines = buildSaleLines(rng, popularity, daysAgo);
      if (lines.length === 0) continue;
      const subtotalCents = lines.reduce((s, l) => s + l.subtotalCents, 0);
      const { totalCents, adjustmentCents } = applyRounding(subtotalCents, 10, 'DOWN');
      if (totalCents <= 0) continue;

      // Método de pago
      const r = rng();
      let customerId: number | null = null;
      const payments: PaymentPlan[] = [];
      let method: PaymentMethod = r < 0.55 ? 'CASH' : r < 0.85 ? 'YAPE' : r < 0.93 ? 'PLIN' : 'FIADO';
      if (method === 'FIADO') {
        const customer = weighted(rng, customers.map((c, i) => [c, [5, 3, 2][i] ?? 1] as const));
        if ((debts.get(customer.id) ?? 0) + totalCents <= customer.limitCents) {
          customerId = customer.id;
          debts.set(customer.id, (debts.get(customer.id) ?? 0) + totalCents);
        } else {
          method = 'CASH';
        }
      }
      if (method === 'FIADO') {
        payments.push({ method: 'FIADO', amountCents: totalCents });
      } else if (method === 'CASH') {
        if (totalCents >= 800 && rng() < 0.12) {
          const cashPart = Math.floor((totalCents / 2) / 100) * 100;
          payments.push({ method: 'CASH', amountCents: cashPart, tenderedCents: cashPart });
          payments.push({ method: rng() < 0.8 ? 'YAPE' : 'PLIN', amountCents: totalCents - cashPart });
        } else {
          const exact = rng() < 0.2;
          const bill = [500, 1000, 2000, 5000, 10_000].find((b) => b >= totalCents) ?? 20_000;
          payments.push({ method: 'CASH', amountCents: totalCents, tenderedCents: exact ? totalCents : bill });
        }
      } else {
        payments.push({ method, amountCents: totalCents });
      }
      for (const p of payments) if (p.method === 'CASH') cashSalesCents += p.amountCents;

      ticket += 1;
      salesData.push({
        ticketNumber: ticket,
        lines,
        payments,
        at,
        data: {
          ticketNumber: ticket,
          cashSessionId: session.id,
          customerId,
          userId: rng() < 0.93 ? cashierId : adminId,
          status: 'COMPLETED',
          origin: 'COUNTER',
          subtotal: centsToDecimal(subtotalCents),
          roundingAdjustment: centsToDecimal(adjustmentCents),
          total: centsToDecimal(totalCents),
          createdAt: at,
          completedAt: at,
        },
      });
    }

    if (salesData.length > 0) {
      const created = await prisma.sale.createManyAndReturn({
        data: salesData.map((s) => s.data) as never,
        select: { id: true, ticketNumber: true },
      });
      const idByTicket = new Map(created.map((s) => [s.ticketNumber as number, s.id]));
      await prisma.saleItem.createMany({
        data: salesData.flatMap((s) =>
          s.lines.map((l) => ({
            saleId: idByTicket.get(s.ticketNumber) as number,
            productId: l.product.id,
            productNameSnapshot: l.product.name,
            saleTypeSnapshot: l.product.saleType,
            quantity: milliToDecimal(l.quantityMilli),
            unitPriceSnapshot: centsToDecimal(l.priceCents),
            unitCostSnapshot: centsToDecimal(l.costCents),
            subtotal: centsToDecimal(l.subtotalCents),
            captureMethod: l.method,
            createdAt: s.at,
          })),
        ),
      });
      await prisma.salePayment.createMany({
        data: salesData.flatMap((s) =>
          s.payments.map((p) => ({
            saleId: idByTicket.get(s.ticketNumber) as number,
            method: p.method,
            amount: centsToDecimal(p.amountCents),
            tenderedAmount: p.tenderedCents === undefined ? null : centsToDecimal(p.tenderedCents),
            changeAmount: p.tenderedCents === undefined ? null : centsToDecimal(p.tenderedCents - p.amountCents),
            verifiedAt: !isToday && (p.method === 'YAPE' || p.method === 'PLIN') ? closeAt : null,
            createdAt: s.at,
          })),
        ),
      });
      totalSales += salesData.length;
    }

    // ── Movimientos de efectivo y abonos de fiados
    let cashOutCents = 0;
    let cashInCents = 0;
    if (rng() < 0.7 && (!isToday || now.getTime() > limaInstant(0, 9 * 60 + 30, now).getTime())) {
      cashOutCents = pick(rng, [2000, 2500, 3000, 3500]);
      await prisma.cashMovement.create({
        data: {
          cashSessionId: session.id,
          type: 'OUT',
          amount: centsToDecimal(cashOutCents),
          reason: 'Pago al panadero',
          createdAt: limaInstant(daysAgo, 9 * 60 + 30, now),
        },
      });
    }
    if (rng() < 0.12) {
      cashInCents = 2000;
      await prisma.cashMovement.create({
        data: {
          cashSessionId: session.id,
          type: 'IN',
          amount: centsToDecimal(cashInCents),
          reason: 'Sencillo para dar vuelto',
          createdAt: limaInstant(daysAgo, 6 * 60 + 5, now),
        },
      });
    }
    let abonoCashCents = 0;
    if (weekday === 6 && !isToday) {
      for (const customer of customers) {
        const debt = debts.get(customer.id) ?? 0;
        if (debt < 500) continue;
        const wanted = Math.floor((debt * pick(rng, [0.6, 1, 1])) / 500) * 500;
        const amount = Math.max(500, wanted);
        const method: PaymentMethod = rng() < 0.7 ? 'CASH' : 'YAPE';
        await prisma.customerPayment.create({
          data: {
            customerId: customer.id,
            cashSessionId: session.id,
            method,
            amount: centsToDecimal(amount),
            notes: amount >= debt ? 'Pagó todo' : 'Abono parcial',
            createdAt: limaInstant(daysAgo, 19 * 60 + 5, now),
          },
        });
        debts.set(customer.id, debt - amount);
        if (method === 'CASH') abonoCashCents += amount;
      }
    }

    // ── Merma del día
    if (!isToday && rng() < 0.7) {
      for (let i = 0; i < int(rng, 1, 2); i++) {
        const p = pick(rng, produce);
        const qtyMilli = int(rng, 2, 12) * 100;
        await prisma.wasteRecord.create({
          data: {
            productId: p.id,
            quantity: milliToDecimal(qtyMilli),
            estimatedCostLoss: centsToDecimal(lineSubtotalCents(qtyMilli, priceOn(p, daysAgo).cost)),
            reason: pick(rng, WASTE_REASONS),
            recordedAt: limaInstant(daysAgo, 20 * 60 + 30, now),
          },
        });
      }
    }

    // ── Cierre (los días anteriores; hoy la caja queda abierta)
    if (!isToday) {
      const expectedCents = openingCents + cashSalesCents + abonoCashCents + cashInCents - cashOutCents;
      const diff = pick(rng, [0, 0, 0, 0, 0, -50, -100, 50, -20, 10, -200]);
      const countedCents = expectedCents + diff;
      await prisma.cashSession.update({
        where: { id: session.id },
        data: {
          status: 'CLOSED',
          closedAt: new Date(closeAt.getTime() + int(rng, 0, 25) * 60_000),
          expectedCash: centsToDecimal(expectedCents),
          countedCash: centsToDecimal(countedCents),
          difference: centsToDecimal(diff),
          closedById: rng() < 0.85 ? cashierId : adminId,
          notes: diff < 0 ? 'Faltó sencillo' : diff > 0 ? 'Sobró un poco' : null,
        },
      });
    }
  }

  return { debts, lastTicket: ticket, sales: totalSales, sessions: totalSessions, todaySessionId };
}
