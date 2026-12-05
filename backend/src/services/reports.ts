/**
 * Reportes del dashboard. Los días son días calendario de Lima y la ganancia
 * usa el costo guardado en cada venta (no el costo actual del producto).
 */
import type {
  CaptureMethod,
  PaymentMethod,
  ReportSummary,
  ReportTotals,
  SaleType,
} from '@bodega/shared';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { badRequest } from '../lib/http.ts';
import { addDaysToKey, limaDateKey, limaParts } from '../lib/lima.ts';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface SaleRow {
  at: Date;
  total: number;
  rounding: number;
  cost: number;
}

async function fetchSales(prisma: PrismaClient, from: string, to: string): Promise<SaleRow[]> {
  return prisma.$queryRaw<SaleRow[]>`
    SELECT s."completedAt" AS at,
           round(s.total * 100)::float8 AS total,
           round(s."roundingAdjustment" * 100)::float8 AS rounding,
           round(coalesce((SELECT sum(i.quantity * i."unitCostSnapshot") FROM "SaleItem" i WHERE i."saleId" = s.id), 0) * 100)::float8 AS cost
    FROM "Sale" s
    WHERE s.status = 'COMPLETED'
      AND (s."completedAt" AT TIME ZONE 'America/Lima')::date BETWEEN ${from}::date AND ${to}::date`;
}

async function wasteCents(prisma: PrismaClient, from: string, to: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ cents: number }>>`
    SELECT round(coalesce(sum("estimatedCostLoss"), 0) * 100)::float8 AS cents
    FROM "WasteRecord"
    WHERE ("recordedAt" AT TIME ZONE 'America/Lima')::date BETWEEN ${from}::date AND ${to}::date`;
  return rows[0]?.cents ?? 0;
}

function totalsOf(rows: SaleRow[], waste: number): ReportTotals {
  const revenue = rows.reduce((sum, r) => sum + r.total, 0);
  const cost = rows.reduce((sum, r) => sum + r.cost, 0);
  return {
    revenueCents: revenue,
    profitCents: Math.round(revenue - cost),
    tickets: rows.length,
    avgTicketCents: rows.length ? Math.round(revenue / rows.length) : 0,
    wasteCents: waste,
    roundingCents: rows.reduce((sum, r) => sum + r.rounding, 0),
  };
}

export function resolveRange(from?: string, to?: string, now = new Date()): { from: string; to: string } {
  const today = limaDateKey(now);
  const end = to ?? today;
  const start = from ?? addDaysToKey(end, -6);
  if (!DATE_RE.test(start) || !DATE_RE.test(end)) throw badRequest('Las fechas deben tener el formato AAAA-MM-DD');
  if (start > end) throw badRequest('La fecha de inicio es posterior a la de fin');
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  if (days > 366) throw badRequest('El periodo máximo es de un año');
  return { from: start, to: end };
}

export async function reportSummary(prisma: PrismaClient, from: string, to: string): Promise<ReportSummary> {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  const prevTo = addDaysToKey(from, -1);
  const prevFrom = addDaysToKey(prevTo, -(days - 1));

  const [rows, waste, prevRows, prevWaste, byPayment, byCategory, topProducts, lowStock, captureMethods] = await Promise.all([
    fetchSales(prisma, from, to),
    wasteCents(prisma, from, to),
    fetchSales(prisma, prevFrom, prevTo),
    wasteCents(prisma, prevFrom, prevTo),
    prisma.$queryRaw<Array<{ method: PaymentMethod; cents: number; count: number }>>`
      SELECT p.method::text AS method, round(sum(p.amount) * 100)::float8 AS cents, count(*)::int AS count
      FROM "SalePayment" p JOIN "Sale" s ON s.id = p."saleId"
      WHERE s.status = 'COMPLETED'
        AND (s."completedAt" AT TIME ZONE 'America/Lima')::date BETWEEN ${from}::date AND ${to}::date
      GROUP BY p.method ORDER BY cents DESC`,
    prisma.$queryRaw<Array<{ category: string; color: string; revenue: number; profit: number }>>`
      SELECT c.name AS category, c.color,
             round(sum(i.subtotal) * 100)::float8 AS revenue,
             round(sum(i.subtotal - i.quantity * i."unitCostSnapshot") * 100)::float8 AS profit
      FROM "SaleItem" i
      JOIN "Sale" s ON s.id = i."saleId"
      JOIN "Product" p ON p.id = i."productId"
      JOIN "Category" c ON c.id = p."categoryId"
      WHERE s.status = 'COMPLETED'
        AND (s."completedAt" AT TIME ZONE 'America/Lima')::date BETWEEN ${from}::date AND ${to}::date
      GROUP BY c.name, c.color ORDER BY revenue DESC`,
    prisma.$queryRaw<
      Array<{ id: number; name: string; imageUrl: string | null; icon: string | null; saleType: SaleType; qty: number; revenue: number; profit: number }>
    >`
      SELECT p.id, p.name, p."imageUrl", p.icon, p."saleType"::text AS "saleType",
             round(sum(i.quantity) * 1000)::float8 AS qty,
             round(sum(i.subtotal) * 100)::float8 AS revenue,
             round(sum(i.subtotal - i.quantity * i."unitCostSnapshot") * 100)::float8 AS profit
      FROM "SaleItem" i
      JOIN "Sale" s ON s.id = i."saleId"
      JOIN "Product" p ON p.id = i."productId"
      WHERE s.status = 'COMPLETED'
        AND (s."completedAt" AT TIME ZONE 'America/Lima')::date BETWEEN ${from}::date AND ${to}::date
      GROUP BY p.id, p.name, p."imageUrl", p.icon, p."saleType" ORDER BY revenue DESC LIMIT 10`,
    prisma.$queryRaw<
      Array<{ id: number; name: string; imageUrl: string | null; icon: string | null; saleType: SaleType; stock: string; min: string }>
    >`
      SELECT id, name, "imageUrl", icon, "saleType"::text AS "saleType", "stockQuantity"::text AS stock, "minStockAlert"::text AS min
      FROM "Product"
      WHERE "isActive" AND "trackStock" AND "saleType" <> 'PACK' AND "minStockAlert" > 0 AND "stockQuantity" <= "minStockAlert"
      ORDER BY ("stockQuantity" / "minStockAlert") ASC, name LIMIT 12`,
    prisma.$queryRaw<Array<{ method: CaptureMethod; count: number }>>`
      SELECT i."captureMethod"::text AS method, count(*)::int AS count
      FROM "SaleItem" i JOIN "Sale" s ON s.id = i."saleId"
      WHERE s.status = 'COMPLETED'
        AND (s."completedAt" AT TIME ZONE 'America/Lima')::date BETWEEN ${from}::date AND ${to}::date
      GROUP BY i."captureMethod" ORDER BY count DESC`,
  ]);

  // Serie diaria (con ceros en los días sin ventas) y por hora, en hora de Lima.
  const dayMap = new Map<string, { revenue: number; cost: number; tickets: number }>();
  const hourMap = new Map<number, { tickets: number; revenue: number }>();
  for (const r of rows) {
    const key = limaDateKey(r.at);
    const d = dayMap.get(key) ?? { revenue: 0, cost: 0, tickets: 0 };
    d.revenue += r.total;
    d.cost += r.cost;
    d.tickets += 1;
    dayMap.set(key, d);
    const hour = limaParts(r.at).hh;
    const h = hourMap.get(hour) ?? { tickets: 0, revenue: 0 };
    h.tickets += 1;
    h.revenue += r.total;
    hourMap.set(hour, h);
  }
  const byDay: ReportSummary['byDay'] = [];
  for (let i = 0; i < days; i++) {
    const date = addDaysToKey(from, i);
    const d = dayMap.get(date);
    byDay.push({
      date,
      revenueCents: d?.revenue ?? 0,
      profitCents: d ? Math.round(d.revenue - d.cost) : 0,
      tickets: d?.tickets ?? 0,
    });
  }
  const byHour: ReportSummary['byHour'] = [];
  for (let hour = 0; hour <= 23; hour++) {
    const h = hourMap.get(hour);
    byHour.push({ hour, tickets: h?.tickets ?? 0, revenueCents: h?.revenue ?? 0 });
  }

  return {
    from,
    to,
    totals: totalsOf(rows, waste),
    previous: totalsOf(prevRows, prevWaste),
    byDay,
    byHour,
    byPayment: byPayment.map((p) => ({ method: p.method, amountCents: p.cents, count: p.count })),
    byCategory: byCategory.map((c) => ({ category: c.category, color: c.color, revenueCents: c.revenue, profitCents: Math.round(c.profit) })),
    topProducts: topProducts.map((p) => ({
      productId: p.id,
      name: p.name,
      imageUrl: p.imageUrl,
      icon: p.icon,
      saleType: p.saleType,
      quantityMilli: p.qty,
      revenueCents: p.revenue,
      profitCents: Math.round(p.profit),
    })),
    lowStock: lowStock.map((p) => ({
      productId: p.id,
      name: p.name,
      imageUrl: p.imageUrl,
      icon: p.icon,
      saleType: p.saleType,
      stock: Number(p.stock),
      minStock: Number(p.min),
    })),
    captureMethods,
  };
}
