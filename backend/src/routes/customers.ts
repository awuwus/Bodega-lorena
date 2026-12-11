import { Router } from 'express';
import { z } from 'zod';
import { centsToDecimal, formatSoles, type ApiCustomer, type ApiCustomerDetail } from '@bodega/shared';
import { currentUser, requireRole } from '../lib/auth.ts';
import { badRequest, conflict, intParam, notFound, parse } from '../lib/http.ts';
import { cents, iso } from '../lib/units.ts';
import type { Customer, PrismaClient } from '../generated/prisma/client.ts';

const customerSchema = z.object({
  name: z.string().trim().min(2, 'Escribe el nombre').max(80),
  phone: z.string().trim().max(30).nullish().transform((v) => v || null),
  creditLimitCents: z.number().int().min(0).max(5_000_000).optional(),
  notes: z.string().trim().max(300).nullish().transform((v) => v || null),
  isActive: z.boolean().optional(),
});

const chargeSchema = z.object({
  amountCents: z.number().int().positive('El monto debe ser mayor a cero').max(5_000_000),
  notes: z.string().trim().max(200).nullish(),
});

const abonoSchema = z.object({
  method: z.enum(['CASH', 'YAPE', 'PLIN']),
  amountCents: z.number().int().positive().max(5_000_000),
  notes: z.string().trim().max(200).nullish(),
});

function serialize(c: Customer, lastPurchase: Date | null): ApiCustomer {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    creditLimitCents: cents(c.creditLimit),
    debtCents: cents(c.currentDebt),
    notes: c.notes,
    lastPurchaseAt: iso(lastPurchase),
  };
}

function assertNoDebt(c: Customer): void {
  const debt = cents(c.currentDebt);
  if (debt > 0) throw conflict(`${c.name} debe ${formatSoles(debt)}: cóbrale o anula su deuda antes de eliminarlo`, 'HAS_DEBT');
}

export function customersRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const [customers, last] = await Promise.all([
      prisma.customer.findMany({ where: { isActive: true }, orderBy: [{ currentDebt: 'desc' }, { name: 'asc' }] }),
      prisma.sale.groupBy({
        by: ['customerId'],
        where: { status: 'COMPLETED', customerId: { not: null } },
        _max: { completedAt: true },
      }),
    ]);
    const lastBy = new Map(last.map((l) => [l.customerId, l._max.completedAt]));
    res.json(customers.map((c) => serialize(c, lastBy.get(c.id) ?? null)));
  });

  router.post('/', async (req, res) => {
    const input = parse(customerSchema, req.body);
    const user = currentUser(req);
    // El límite de crédito lo fija solo la dueña: un cajero crea al casero sin crédito.
    const limit = user.role === 'OWNER' ? (input.creditLimitCents ?? 0) : 0;
    const created = await prisma.customer.create({
      data: { name: input.name, phone: input.phone, notes: input.notes, creditLimit: centsToDecimal(limit) },
    });
    res.status(201).json(serialize(created, null));
  });

  router.get('/:id', async (req, res) => {
    const id = intParam(req.params.id);
    const customer = await prisma.customer.findUnique({ where: { id } });
    if (!customer) throw notFound('El casero no existe');
    const [fiados, abonos, charges, last] = await Promise.all([
      prisma.sale.findMany({
        where: { customerId: id, status: 'COMPLETED', payments: { some: { method: 'FIADO' } } },
        include: { payments: { where: { method: 'FIADO' } }, items: { select: { productNameSnapshot: true, quantity: true, saleTypeSnapshot: true } } },
        orderBy: { completedAt: 'desc' },
        take: 40,
      }),
      prisma.customerPayment.findMany({ where: { customerId: id }, orderBy: { createdAt: 'desc' }, take: 40, include: { user: { select: { name: true } } } }),
      prisma.customerCharge.findMany({
        where: { customerId: id, voidedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 40,
        include: { user: { select: { name: true } } },
      }),
      prisma.sale.aggregate({ where: { customerId: id, status: 'COMPLETED' }, _max: { completedAt: true } }),
    ]);
    const detail: ApiCustomerDetail = {
      ...serialize(customer, last._max.completedAt),
      fiados: fiados.map((s) => ({
        saleId: s.id,
        ticketNumber: s.ticketNumber,
        at: (s.completedAt ?? s.createdAt).toISOString(),
        amountCents: s.payments.reduce((sum, p) => sum + cents(p.amount), 0),
        items: s.items.map((i) => {
          const q = Number(i.quantity.toFixed(3));
          return i.saleTypeSnapshot === 'WEIGHT' ? `${i.productNameSnapshot} ${q} kg` : `${q} × ${i.productNameSnapshot}`;
        }),
      })),
      abonos: abonos.map((a) => ({
        id: a.id,
        at: a.createdAt.toISOString(),
        method: a.method,
        amountCents: cents(a.amount),
        notes: a.notes,
        userName: a.user?.name ?? null,
      })),
      charges: charges.map((c) => ({
        id: c.id,
        at: c.createdAt.toISOString(),
        amountCents: cents(c.amount),
        notes: c.notes,
        userName: c.user?.name ?? null,
      })),
    };
    res.json(detail);
  });

  router.patch('/:id', requireRole('OWNER'), async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(customerSchema.partial(), req.body);
    const current = await prisma.customer.findUnique({ where: { id } });
    if (!current || !current.isActive) throw notFound('El casero no existe');
    if (input.isActive === false) assertNoDebt(current);
    const updated = await prisma.customer.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.phone !== undefined && { phone: input.phone }),
        ...(input.notes !== undefined && { notes: input.notes }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        ...(input.creditLimitCents !== undefined && { creditLimit: centsToDecimal(input.creditLimitCents) }),
      },
    });
    res.json(serialize(updated, null));
  });

  // Eliminar: se oculta (las ventas pasadas se conservan). Solo sin deuda.
  router.delete('/:id', requireRole('OWNER'), async (req, res) => {
    const id = intParam(req.params.id);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${id} FOR UPDATE`;
      const customer = await tx.customer.findUnique({ where: { id } });
      if (!customer || !customer.isActive) throw notFound('El casero no existe');
      assertNoDebt(customer);
      await tx.customer.update({ where: { id }, data: { isActive: false } });
    });
    res.json({ ok: true });
  });

  // Deuda anotada a mano (lo del cuaderno): sube la deuda sin venta y sin tocar la caja.
  router.post('/:id/charges', requireRole('OWNER'), async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(chargeSchema, req.body);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${id} FOR UPDATE`;
      const customer = await tx.customer.findUnique({ where: { id } });
      if (!customer || !customer.isActive) throw notFound('El casero no existe');
      await tx.customerCharge.create({
        data: { customerId: id, amount: centsToDecimal(input.amountCents), notes: input.notes?.trim() || null, userId: currentUser(req).id },
      });
      return tx.customer.update({ where: { id }, data: { currentDebt: centsToDecimal(cents(customer.currentDebt) + input.amountCents) } });
    });
    res.status(201).json(serialize(result, null));
  });

  // Anular una deuda anotada por error.
  router.post('/:id/charges/:chargeId/void', requireRole('OWNER'), async (req, res) => {
    const id = intParam(req.params.id);
    const chargeId = intParam(req.params.chargeId);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${id} FOR UPDATE`;
      const charge = await tx.customerCharge.findUnique({ where: { id: chargeId } });
      if (!charge || charge.customerId !== id) throw notFound('Esa deuda no existe');
      if (charge.voidedAt) throw conflict('Esa deuda ya fue anulada');
      const customer = await tx.customer.findUniqueOrThrow({ where: { id } });
      await tx.customerCharge.update({ where: { id: chargeId }, data: { voidedAt: new Date() } });
      const newDebt = Math.max(0, cents(customer.currentDebt) - cents(charge.amount));
      return tx.customer.update({ where: { id }, data: { currentDebt: centsToDecimal(newDebt) } });
    });
    res.json(serialize(result, null));
  });

  // Abono (total o parcial) a la deuda de un casero.
  router.post('/:id/payments', async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(abonoSchema, req.body);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${id} FOR UPDATE`;
      const customer = await tx.customer.findUnique({ where: { id } });
      if (!customer) throw notFound('El casero no existe');
      const debt = cents(customer.currentDebt);
      if (debt <= 0) throw conflict(`${customer.name} no tiene deuda`);
      if (input.amountCents > debt) throw badRequest(`El abono (${formatSoles(input.amountCents)}) es mayor que la deuda (${formatSoles(debt)})`);

      const session = await tx.cashSession.findFirst({ where: { status: 'OPEN' }, orderBy: { id: 'desc' } });
      if (input.method === 'CASH' && !session) throw conflict('Abre la caja para recibir efectivo', 'NO_CASH_SESSION');

      await tx.customerPayment.create({
        data: {
          customerId: id,
          cashSessionId: session?.id ?? null,
          method: input.method,
          amount: centsToDecimal(input.amountCents),
          notes: input.notes?.trim() || null,
          userId: currentUser(req).id,
        },
      });
      return tx.customer.update({ where: { id }, data: { currentDebt: centsToDecimal(debt - input.amountCents) } });
    });
    res.status(201).json(serialize(result, null));
  });

  return router;
}
