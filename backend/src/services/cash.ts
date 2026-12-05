/** Caja: apertura, resumen en vivo, movimientos de efectivo y cierre con conteo. */
import {
  centsToDecimal,
  formatSoles,
  type CashCurrentResponse,
  type CashMovementDto,
  type CashSummary,
} from '@bodega/shared';
import type { Prisma, PrismaClient } from '../generated/prisma/client.ts';
import type { AuthUser } from '../lib/auth.ts';
import { badRequest, conflict, notFound } from '../lib/http.ts';
import { cents, iso } from '../lib/units.ts';

type Db = PrismaClient | Prisma.TransactionClient;

interface MethodRow {
  method: string;
  cents: number;
}

/** Calcula el resumen de una caja (abierta o cerrada) desde las ventas reales. */
export async function cashSummary(db: Db, sessionId: number): Promise<CashSummary> {
  const session = await db.cashSession.findUnique({
    where: { id: sessionId },
    include: { openedBy: { select: { name: true } }, closedBy: { select: { name: true } } },
  });
  if (!session) throw notFound('La caja no existe');

  // Secuencial a propósito: dentro de una transacción todas las consultas comparten una conexión.
  const byMethod = await db.$queryRaw<MethodRow[]>`
    SELECT p.method::text AS method, round(coalesce(sum(p.amount), 0) * 100)::float8 AS cents
    FROM "SalePayment" p JOIN "Sale" s ON s.id = p."saleId"
    WHERE s."cashSessionId" = ${sessionId} AND s.status = 'COMPLETED'
    GROUP BY p.method`;
  const salesStats = await db.$queryRaw<Array<{ tickets: number; revenue: number; rounding: number; cost: number }>>`
    SELECT count(*)::int AS tickets,
           round(coalesce(sum(s.total), 0) * 100)::float8 AS revenue,
           round(coalesce(sum(s."roundingAdjustment"), 0) * 100)::float8 AS rounding,
           round(coalesce(sum((SELECT sum(i.quantity * i."unitCostSnapshot") FROM "SaleItem" i WHERE i."saleId" = s.id)), 0) * 100)::float8 AS cost
    FROM "Sale" s WHERE s."cashSessionId" = ${sessionId} AND s.status = 'COMPLETED'`;
  const abonos = await db.$queryRaw<MethodRow[]>`
    SELECT method::text AS method, round(coalesce(sum(amount), 0) * 100)::float8 AS cents
    FROM "CustomerPayment" WHERE "cashSessionId" = ${sessionId} GROUP BY method`;
  const movements = await db.cashMovement.findMany({ where: { cashSessionId: sessionId } });
  const unverified = await db.salePayment.count({
    where: { method: { in: ['YAPE', 'PLIN'] }, verifiedAt: null, sale: { cashSessionId: sessionId, status: 'COMPLETED' } },
  });
  const paused = await db.sale.count({ where: { status: 'PAUSED' } });

  const sales = (m: string) => byMethod.find((r) => r.method === m)?.cents ?? 0;
  const abono = (m: string) => abonos.find((r) => r.method === m)?.cents ?? 0;
  const stats = salesStats[0] ?? { tickets: 0, revenue: 0, rounding: 0, cost: 0 };
  const cashIn = movements.filter((m) => m.type === 'IN').reduce((sum, m) => sum + cents(m.amount), 0);
  const cashOut = movements.filter((m) => m.type === 'OUT').reduce((sum, m) => sum + cents(m.amount), 0);
  const opening = cents(session.openingAmount);
  const expected = opening + sales('CASH') + abono('CASH') + cashIn - cashOut;

  return {
    sessionId: session.id,
    status: session.status,
    openedAt: session.openedAt.toISOString(),
    closedAt: iso(session.closedAt),
    openedBy: session.openedBy?.name ?? null,
    closedBy: session.closedBy?.name ?? null,
    openingCents: opening,
    cashSalesCents: sales('CASH'),
    abonosCashCents: abono('CASH'),
    cashInCents: cashIn,
    cashOutCents: cashOut,
    expectedCashCents: session.status === 'CLOSED' && session.expectedCash ? cents(session.expectedCash) : expected,
    countedCashCents: session.countedCash === null ? null : cents(session.countedCash),
    differenceCents: session.difference === null ? null : cents(session.difference),
    yapeCents: sales('YAPE'),
    plinCents: sales('PLIN'),
    fiadoCents: sales('FIADO'),
    abonosDigitalCents: abono('YAPE') + abono('PLIN'),
    tickets: stats.tickets,
    revenueCents: stats.revenue,
    profitCents: Math.round(stats.revenue - stats.cost),
    roundingCents: stats.rounding,
    unverifiedDigital: unverified,
    pausedSales: paused,
    notes: session.notes,
  };
}

function serializeMovement(m: {
  id: number;
  type: 'IN' | 'OUT';
  amount: Prisma.Decimal;
  reason: string;
  createdAt: Date;
  user: { name: string } | null;
}): CashMovementDto {
  return { id: m.id, type: m.type, amountCents: cents(m.amount), reason: m.reason, createdAt: m.createdAt.toISOString(), userName: m.user?.name ?? null };
}

export async function currentCash(db: Db): Promise<CashCurrentResponse> {
  const open = await db.cashSession.findFirst({ where: { status: 'OPEN' }, orderBy: { id: 'desc' } });
  if (!open) return { session: null, movements: [] };
  const [session, movements] = await Promise.all([
    cashSummary(db, open.id),
    db.cashMovement.findMany({ where: { cashSessionId: open.id }, orderBy: { createdAt: 'desc' }, include: { user: { select: { name: true } } } }),
  ]);
  return { session, movements: movements.map(serializeMovement) };
}

export async function openCash(prisma: PrismaClient, user: AuthUser, openingCents: number): Promise<CashCurrentResponse> {
  if (!Number.isInteger(openingCents) || openingCents < 0) throw badRequest('El monto inicial no es válido');
  if (openingCents > 5_000_000) throw badRequest('El monto inicial es demasiado alto');
  await prisma.$transaction(async (tx) => {
    // Evita dos cajas abiertas si dos pantallas abren a la vez.
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(7001)) AS l`;
    const open = await tx.cashSession.findFirst({ where: { status: 'OPEN' } });
    if (open) throw conflict('Ya hay una caja abierta', 'CASH_ALREADY_OPEN');
    await tx.cashSession.create({
      data: { openingAmount: centsToDecimal(openingCents), status: 'OPEN', openedById: user.id },
    });
  });
  return currentCash(prisma);
}

export async function addMovement(
  prisma: PrismaClient,
  user: AuthUser,
  input: { type: 'IN' | 'OUT'; amountCents: number; reason: string },
): Promise<CashCurrentResponse> {
  const open = await prisma.cashSession.findFirst({ where: { status: 'OPEN' }, orderBy: { id: 'desc' } });
  if (!open) throw conflict('Abre la caja primero', 'NO_CASH_SESSION');
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw badRequest('El monto debe ser mayor a cero');
  if (input.type === 'OUT') {
    const summary = await cashSummary(prisma, open.id);
    if (input.amountCents > summary.expectedCashCents) {
      throw conflict(`No hay tanto efectivo en la caja (hay ${formatSoles(summary.expectedCashCents)})`, 'NOT_ENOUGH_CASH');
    }
  }
  await prisma.cashMovement.create({
    data: { cashSessionId: open.id, type: input.type, amount: centsToDecimal(input.amountCents), reason: input.reason, userId: user.id },
  });
  return currentCash(prisma);
}

export async function closeCash(
  prisma: PrismaClient,
  user: AuthUser,
  input: { countedCents: number; notes?: string | null },
): Promise<CashSummary> {
  if (!Number.isInteger(input.countedCents) || input.countedCents < 0) throw badRequest('El efectivo contado no es válido');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(7001)) AS l`;
    const open = await tx.cashSession.findFirst({ where: { status: 'OPEN' }, orderBy: { id: 'desc' } });
    if (!open) throw conflict('No hay una caja abierta', 'NO_CASH_SESSION');
    const summary = await cashSummary(tx, open.id);
    const difference = input.countedCents - summary.expectedCashCents;
    await tx.cashSession.update({
      where: { id: open.id },
      data: {
        status: 'CLOSED',
        closedAt: new Date(),
        expectedCash: centsToDecimal(summary.expectedCashCents),
        countedCash: centsToDecimal(input.countedCents),
        difference: centsToDecimal(difference),
        notes: input.notes?.trim() || null,
        closedById: user.id,
      },
    });
    return cashSummary(tx, open.id);
  });
}

export async function listSessions(prisma: PrismaClient, limit: number): Promise<CashSummary[]> {
  const sessions = await prisma.cashSession.findMany({
    where: { status: 'CLOSED' },
    orderBy: { openedAt: 'desc' },
    take: limit,
    select: { id: true },
  });
  return Promise.all(sessions.map((s) => cashSummary(prisma, s.id)));
}
