import { createHash, createHmac } from 'node:crypto';
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ApiCategory, ApiProduct, TenderStats, ApiSale, CashCurrentResponse, CatalogResponse, CheckoutResponse, ReportSummary } from '@bodega/shared';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lookupOpenFoodFacts } from '../src/lib/product-lookup.ts';
import { clearLoginFailures, MAX_ATTEMPTS_PER_USER, recordLoginFailure } from '../src/lib/auth.ts';
import { ADMIN_PASSWORD, CASHIER_PASSWORD, Client, startTestApp, type TestApp } from './helpers.ts';

let app: TestApp;
let owner: Client;
let cashier: Client;
let products: Map<string, ApiProduct>;

const line = (name: string, quantityMilli: number, captureMethod = 'BUTTON') => {
  const product = products.get(name);
  assert.ok(product, `producto de prueba no encontrado: ${name}`);
  return { productId: product.id, quantityMilli, captureMethod };
};
const amountLine = (name: string, amountCents: number) => ({ ...line(name, 0, 'BY_AMOUNT'), amountCents });

async function stockOf(name: string): Promise<number> {
  const list = (await owner.get<ApiProduct[]>('/api/products')).body;
  const product = list.find((p) => p.name === name);
  assert.ok(product, name);
  return product.stock;
}

const cashPay = (amountCents: number, tenderedCents?: number) => ({ method: 'CASH', amountCents, tenderedCents });

before(async () => {
  app = await startTestApp();
  owner = new Client(app.baseUrl);
  cashier = new Client(app.baseUrl);
  assert.equal((await owner.login('admin', ADMIN_PASSWORD)).status, 200);
  assert.equal((await cashier.login('caja', CASHIER_PASSWORD)).status, 200);
  const catalog = (await owner.get<CatalogResponse>('/api/catalog')).body;
  products = new Map(catalog.products.map((p) => [p.name, p]));
});

after(async () => {
  await app.close();
});

describe('seguridad y permisos', () => {
  it('sin sesión todo responde 401, salvo la salud del servicio', async () => {
    const anonymous = new Client(app.baseUrl);
    assert.equal((await anonymous.get('/api/health')).status, 200);
    assert.equal((await anonymous.get('/api/catalog')).status, 401);
    assert.equal((await anonymous.get('/api/cash/current')).status, 401);
    assert.equal((await anonymous.post('/api/sales', {})).status, 401);
  });

  it('login incorrecto da 401 y el correcto deja una cookie HttpOnly', async () => {
    const c = new Client(app.baseUrl);
    assert.equal((await c.login('admin', 'mal')).status, 401);
    const ok = await c.login('ADMIN', ADMIN_PASSWORD); // el usuario no distingue mayúsculas
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('set-cookie') ?? '', /HttpOnly/);
    assert.match(ok.headers.get('set-cookie') ?? '', /SameSite=Lax/);
    const me = await c.get('/api/auth/me');
    assert.equal(me.body.user.role, 'OWNER');
  });

  it('el cajero no ve costos ni reportes ni usuarios; la dueña sí', async () => {
    const forCashier = (await cashier.get<CatalogResponse>('/api/catalog')).body.products;
    assert.ok(forCashier.every((p) => p.costCents === null));
    assert.ok(products.get('Papa blanca')!.costCents! > 0);
    assert.equal((await cashier.get('/api/reports/summary')).status, 403);
    assert.equal((await cashier.get('/api/users')).status, 403);
    assert.equal((await cashier.patch('/api/products/prices', { changes: [{ id: 1, priceCents: 100 }] })).status, 403);
    assert.equal((await owner.get('/api/reports/summary')).status, 200);
  });

  it('rechaza peticiones de otro origen (CSRF) y manda cabeceras de seguridad', async () => {
    const res = await owner.request('POST', '/api/sales/pause', { items: [] }, { origin: 'http://sitio-malo.example' });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'BAD_ORIGIN');
    const health = await owner.get('/api/health');
    assert.match(health.headers.get('content-security-policy') ?? '', /default-src 'self'/);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  });

  it('bloquea tras 5 intentos fallidos seguidos', async () => {
    const c = new Client(app.baseUrl);
    for (let i = 0; i < 5; i++) assert.equal((await c.login('nadie', 'x')).status, 401);
    const blocked = await c.login('nadie', 'x');
    assert.equal(blocked.status, 429);
  });

  it('crear usuarios, desactivarlos y proteger a la última dueña', async () => {
    const created = await owner.post('/api/users', { name: 'María', username: 'maria', password: 'maria-12345', role: 'CASHIER' });
    assert.equal(created.status, 201);
    const maria = new Client(app.baseUrl);
    assert.equal((await maria.login('maria', 'maria-12345')).status, 200);
    await owner.patch(`/api/users/${created.body.id}`, { isActive: false });
    assert.equal((await maria.get('/api/catalog')).status, 401, 'al desactivarla se cierra su sesión');
    assert.equal((await new Client(app.baseUrl).login('maria', 'maria-12345')).status, 401);
    const admin = (await owner.get<Array<{ id: number; username: string }>>('/api/users')).body.find((u) => u.username === 'admin');
    const demote = await owner.patch(`/api/users/${admin!.id}`, { role: 'CASHIER' });
    assert.equal(demote.status, 409);
  });
});

describe('cobro de ventas', () => {
  it('pesa 0.512 kg y 2 leches: precios del servidor, redondeo a favor del cliente y stock (lo pesado no se controla)', async () => {
    const papaBefore = await stockOf('Papa blanca');
    const lecheBefore = await stockOf('Leche Gloria evaporada tarro azul');
    const res = await cashier.post<CheckoutResponse>('/api/sales', {
      items: [line('Papa blanca', 512, 'SCALE'), line('Leche Gloria evaporada tarro azul', 2000, 'BARCODE')],
      payments: [cashPay(960, 1000)],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const sale = res.body.sale;
    assert.equal(sale.status, 'COMPLETED');
    assert.equal(sale.subtotalCents, 128 + 840);
    assert.equal(sale.roundingCents, -8);
    assert.equal(sale.totalCents, 960);
    assert.equal(sale.payments[0]?.changeCents, 40);
    assert.equal(sale.items[0]?.subtotalCents, 128);
    assert.ok(sale.ticketNumber && sale.ticketNumber > 0);
    assert.equal(await stockOf('Papa blanca'), papaBefore, 'la papa es del mercado: no controla stock');
    assert.equal(await stockOf('Leche Gloria evaporada tarro azul'), lecheBefore - 2);
    assert.ok(!res.body.lowStock.some((l) => l.name === 'Papa blanca'));
  });

  it('venta por monto: S/ 2 de limón = 0.400 kg; S/ 2 de pan = 10 panes', async () => {
    const res = await cashier.post<CheckoutResponse>('/api/sales', {
      items: [amountLine('Limón', 200), amountLine('Pan francés', 200)],
      payments: [cashPay(400)],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const [limon, pan] = res.body.sale.items;
    assert.equal(limon?.quantityMilli, 400);
    assert.equal(limon?.subtotalCents, 200);
    assert.equal(pan?.quantityMilli, 10_000);
    assert.equal(pan?.subtotalCents, 200);
  });

  it('un pack descuenta el stock solo de los ingredientes que lo controlan', async () => {
    // La zanahoria se vuelve a controlar; papa y choclo siguen sin control (vienen del mercado).
    const zanahoria = products.get('Zanahoria')!;
    const on = await owner.patch<ApiProduct>(`/api/products/${zanahoria.id}`, { trackStock: true, stock: 20 });
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.equal(on.body.trackStock, true);
    const before = {
      zanahoria: await stockOf('Zanahoria'),
      papa: await stockOf('Papa amarilla'),
      choclo: await stockOf('Choclo'),
    };
    const res = await cashier.post<CheckoutResponse>('/api/sales', {
      items: [line('Pack Verduras para Sopa', 2000)],
      payments: [cashPay(600)],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(before.zanahoria, 20);
    assert.equal((await stockOf('Zanahoria')).toFixed(3), (before.zanahoria - 0.4).toFixed(3));
    assert.equal(await stockOf('Papa amarilla'), before.papa);
    assert.equal(await stockOf('Choclo'), before.choclo);
  });

  it('pago mixto efectivo + Yape suma el total', async () => {
    const res = await cashier.post<CheckoutResponse>('/api/sales', {
      items: [line('Aceite Primor 1 L', 1000), line('Coca-Cola 1.5 L', 1000)],
      payments: [cashPay(1000, 1000), { method: 'YAPE', amountCents: 800 }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.sale.totalCents, 1800);
    assert.deepEqual(res.body.sale.payments.map((p) => p.method), ['CASH', 'YAPE']);
  });

  it('aprende con cuánto pagan en efectivo (solo pagos en efectivo, sin datos del cliente)', async () => {
    assert.equal((await new Client(app.baseUrl).get('/api/sales/tender-stats')).status, 401);
    const before = (await cashier.get<TenderStats>('/api/sales/tender-stats')).body;
    const sale = await cashier.post<CheckoutResponse>('/api/sales', { items: [line('Aceite Primor 1 L', 1000)], payments: [cashPay(1150, 2000)] });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    const after = (await cashier.get<TenderStats>('/api/sales/tender-stats')).body;
    assert.equal(after.samples, before.samples + 1);
    const b = after.buckets.B20!;
    const prev = before.buckets.B20 ?? {};
    assert.equal((b.UP_10 ?? 0) - (prev.UP_10 ?? 0), 0.5, 'S/ 11.50 pagado con 20 = siguiente 10 y siguiente 20');
    assert.equal((b.UP_20 ?? 0) - (prev.UP_20 ?? 0), 0.5);
  });

  it('rechaza pagos que no suman, efectivo insuficiente y cantidades inválidas', async () => {
    const mismatch = await cashier.post('/api/sales', { items: [line('Pan francés', 5000)], payments: [cashPay(50)] });
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.body.code, 'PAYMENT_MISMATCH');
    const short = await cashier.post('/api/sales', { items: [line('Pan francés', 5000)], payments: [cashPay(100, 50)] });
    assert.equal(short.status, 400);
    const fraction = await cashier.post('/api/sales', { items: [line('Leche Gloria evaporada tarro azul', 1500)], payments: [cashPay(630)] });
    assert.equal(fraction.status, 400, 'una lata no se vende en 1.5 unidades');
    const byAmount = await cashier.post('/api/sales', { items: [amountLine('Leche Gloria evaporada tarro azul', 500)], payments: [cashPay(500)] });
    assert.equal(byAmount.status, 400, 'la leche no se vende por monto');
    const empty = await cashier.post('/api/sales', { items: [], payments: [cashPay(100)] });
    assert.equal(empty.status, 400);
  });

  it('el correlativo de tickets no se repite con ventas simultáneas y el stock cuadra', async () => {
    const before = await stockOf('Atún filete');
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        cashier.post<CheckoutResponse>('/api/sales', { items: [line('Atún filete', 1000)], payments: [cashPay(650)] }),
      ),
    );
    assert.ok(results.every((r) => r.status === 201), JSON.stringify(results.map((r) => r.body)));
    const tickets = results.map((r) => r.body.sale.ticketNumber as number).sort((a, b) => a - b);
    assert.equal(new Set(tickets).size, 6);
    assert.equal(tickets[5]! - tickets[0]!, 5, 'consecutivos, sin huecos');
    assert.equal(await stockOf('Atún filete'), before - 6);
    const low = results.at(-1)!.body.lowStock;
    assert.ok(low.some((p) => p.name === 'Atún filete'), 'avisa que el atún quedó bajo el mínimo');
  });

  it('pausar una venta y retomarla en un clic', async () => {
    const paused = await cashier.post<ApiSale>('/api/sales/pause', {
      label: 'Señora del pasillo',
      items: [line('Pan francés', 6000), line('Tomate italiano', 500, 'SCALE')],
    });
    assert.equal(paused.status, 201, JSON.stringify(paused.body));
    assert.equal(paused.body.status, 'PAUSED');
    const list = (await cashier.get<ApiSale[]>('/api/sales/paused')).body;
    assert.ok(list.some((s) => s.id === paused.body.id && s.label === 'Señora del pasillo'));

    const paid = await cashier.post<CheckoutResponse>('/api/sales', {
      saleId: paused.body.id,
      items: [line('Pan francés', 6000), line('Tomate italiano', 500, 'SCALE'), line('Pan francés', 1000)],
      payments: [{ method: 'YAPE', amountCents: 310 }],
    });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    assert.equal(paid.body.sale.id, paused.body.id, 'la misma venta pasa a cobrada');
    assert.equal(paid.body.sale.status, 'COMPLETED');
    assert.equal(paid.body.sale.items.length, 3);
    assert.ok(!(await cashier.get<ApiSale[]>('/api/sales/paused')).body.some((s) => s.id === paused.body.id));

    const again = await cashier.post('/api/sales', { saleId: paused.body.id, items: [line('Pan francés', 1000)], payments: [cashPay(20)] });
    assert.equal(again.status, 409, 'no se puede cobrar dos veces la misma venta');
  });
});

describe('fiados', () => {
  let casero: { id: number; name: string };

  before(async () => {
    const created = await owner.post('/api/customers', { name: 'Casero de prueba', phone: '988 777 666', creditLimitCents: 10_000 });
    assert.equal(created.status, 201);
    casero = created.body;
  });

  it('exige elegir casero para fiar', async () => {
    const res = await cashier.post('/api/sales', { items: [line('Pan francés', 5000)], payments: [{ method: 'FIADO', amountCents: 100 }] });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'FIADO_NEEDS_CUSTOMER');
  });

  it('fía dentro del límite, sube la deuda y bloquea al pasarse', async () => {
    const ok = await cashier.post<CheckoutResponse>('/api/sales', {
      customerId: casero.id,
      items: [line('Aceite Primor 1 L', 5000)], // 5 × S/ 11.50 = S/ 57.50 -> redondeado S/ 57.50
      payments: [{ method: 'FIADO', amountCents: 5750 }],
    });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    let detail = (await cashier.get(`/api/customers/${casero.id}`)).body;
    assert.equal(detail.debtCents, 5750);

    const over = await cashier.post('/api/sales', {
      customerId: casero.id,
      items: [line('Aceite Primor 1 L', 4000)], // S/ 46.00: 57.50 + 46.00 > 100.00
      payments: [{ method: 'FIADO', amountCents: 4600 }],
    });
    assert.equal(over.status, 409);
    assert.equal(over.body.code, 'CREDIT_LIMIT');
    detail = (await cashier.get(`/api/customers/${casero.id}`)).body;
    assert.equal(detail.debtCents, 5750, 'la venta rechazada no cambia la deuda');
  });

  it('dos fiados simultáneos no pasan el límite', async () => {
    // Quedan S/ 42.50 de crédito: cada venta es de S/ 30.00, solo una cabe.
    const one = () =>
      cashier.post('/api/sales', {
        customerId: casero.id,
        items: [line('Detergente Bolívar', 5000)],
        payments: [{ method: 'FIADO', amountCents: 3000 }],
      });
    const [a, b] = await Promise.all([one(), one()]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    assert.equal((await cashier.get(`/api/customers/${casero.id}`)).body.debtCents, 8750);
  });

  it('abona parcial y rechaza abonar más de lo que debe', async () => {
    const abono = await cashier.post(`/api/customers/${casero.id}/payments`, { method: 'YAPE', amountCents: 2000 });
    assert.equal(abono.status, 201);
    assert.equal(abono.body.debtCents, 6750);
    const tooMuch = await cashier.post(`/api/customers/${casero.id}/payments`, { method: 'CASH', amountCents: 999_999 });
    assert.equal(tooMuch.status, 400);
    const detail = (await cashier.get(`/api/customers/${casero.id}`)).body;
    assert.equal(detail.abonos.length, 1);
    assert.equal(detail.fiados.length, 2);
  });

  it('anular una venta fiada devuelve stock y deuda (solo la dueña)', async () => {
    const stockBefore = await stockOf('Coca-Cola 1.5 L');
    const debtBefore = (await cashier.get(`/api/customers/${casero.id}`)).body.debtCents;
    const sale = await cashier.post<CheckoutResponse>('/api/sales', {
      customerId: casero.id,
      items: [line('Coca-Cola 1.5 L', 2000)],
      payments: [{ method: 'FIADO', amountCents: 1300 }],
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    assert.equal(await stockOf('Coca-Cola 1.5 L'), stockBefore - 2);

    assert.equal((await cashier.post(`/api/sales/${sale.body.sale.id}/cancel`)).status, 403);
    const cancelled = await owner.post<ApiSale>(`/api/sales/${sale.body.sale.id}/cancel`);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.status, 'CANCELLED');
    assert.equal(await stockOf('Coca-Cola 1.5 L'), stockBefore);
    assert.equal((await cashier.get(`/api/customers/${casero.id}`)).body.debtCents, debtBefore);
  });

  it('la dueña anota una deuda del cuaderno sin tocar la caja y puede anularla', async () => {
    const debtBefore = (await cashier.get(`/api/customers/${casero.id}`)).body.debtCents;
    const cashBefore = (await owner.get<CashCurrentResponse>('/api/cash/current')).body.session?.expectedCashCents ?? null;
    assert.equal((await cashier.post(`/api/customers/${casero.id}/charges`, { amountCents: 20_000 })).status, 403);
    assert.equal((await owner.post(`/api/customers/${casero.id}/charges`, { amountCents: 0 })).status, 400);

    // No la frena el límite de fiado: es una deuda que ya existía.
    const charged = await owner.post(`/api/customers/${casero.id}/charges`, { amountCents: 20_000, notes: 'Deuda del cuaderno' });
    assert.equal(charged.status, 201, JSON.stringify(charged.body));
    assert.equal(charged.body.debtCents, debtBefore + 20_000);
    const detail = (await cashier.get(`/api/customers/${casero.id}`)).body;
    assert.equal(detail.charges.length, 1);
    assert.equal(detail.charges[0].notes, 'Deuda del cuaderno');
    assert.equal(detail.charges[0].amountCents, 20_000);
    const cashAfter = (await owner.get<CashCurrentResponse>('/api/cash/current')).body.session?.expectedCashCents ?? null;
    assert.equal(cashAfter, cashBefore, 'anotar deuda no mueve la caja');

    const chargeId = detail.charges[0].id;
    assert.equal((await cashier.post(`/api/customers/${casero.id}/charges/${chargeId}/void`)).status, 403);
    const voided = await owner.post(`/api/customers/${casero.id}/charges/${chargeId}/void`);
    assert.equal(voided.status, 200);
    assert.equal(voided.body.debtCents, debtBefore);
    assert.equal((await owner.post(`/api/customers/${casero.id}/charges/${chargeId}/void`)).status, 409);
    assert.equal((await cashier.get(`/api/customers/${casero.id}`)).body.charges.length, 0);
  });

  it('la dueña edita al casero; uno que no existe da 404', async () => {
    const otro = (await owner.post('/api/customers', { name: 'Casero para editar' })).body;
    const edited = await owner.patch(`/api/customers/${otro.id}`, { name: 'Casero editado', phone: '911 222 333', notes: 'Vive al frente' });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.name, 'Casero editado');
    assert.equal(edited.body.phone, '911 222 333');
    assert.equal(edited.body.notes, 'Vive al frente');
    assert.equal((await cashier.patch(`/api/customers/${otro.id}`, { name: 'Otro' })).status, 403);
    assert.equal((await owner.patch('/api/customers/999999', { name: 'Nadie' })).status, 404);
  });

  it('no se elimina a un casero que debe; sin deuda se oculta de la lista', async () => {
    const created = (await owner.post('/api/customers', { name: 'Casero a eliminar' })).body;
    await owner.post(`/api/customers/${created.id}/charges`, { amountCents: 5000 });
    assert.equal((await cashier.delete(`/api/customers/${created.id}`)).status, 403);
    const blocked = await owner.delete(`/api/customers/${created.id}`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'HAS_DEBT');
    assert.equal((await owner.patch(`/api/customers/${created.id}`, { isActive: false })).status, 409);

    assert.equal((await cashier.post(`/api/customers/${created.id}/payments`, { method: 'YAPE', amountCents: 5000 })).status, 201);
    assert.equal((await owner.delete(`/api/customers/${created.id}`)).status, 200);
    const list = (await cashier.get<Array<{ id: number }>>('/api/customers')).body;
    assert.ok(!list.some((c) => c.id === created.id));
    assert.equal((await owner.delete(`/api/customers/${created.id}`)).status, 404);
  });
});

describe('inventario y precios', () => {
  it('actualización masiva de precios guarda historial y no cambia lo que no cambió', async () => {
    const limon = products.get('Limón')!;
    const tomate = products.get('Tomate italiano')!;
    const res = await owner.patch('/api/products/prices', {
      changes: [
        { id: limon.id, costCents: 400, priceCents: 560 },
        { id: tomate.id, priceCents: tomate.priceCents }, // sin cambio
      ],
    });
    assert.equal(res.body.updated, 1);
    const history = (await owner.get<Array<{ oldPriceCents: number; newPriceCents: number; source: string }>>(`/api/products/${limon.id}/price-history`)).body;
    assert.equal(history[0]?.newPriceCents, 560);
    assert.equal(history[0]?.oldPriceCents, limon.priceCents);
    assert.equal(history[0]?.source, 'BULK_EDIT');
    // La venta ya usa el precio nuevo.
    const fresh = (await owner.get<ApiProduct[]>('/api/products')).body.find((p) => p.id === limon.id)!;
    assert.equal(fresh.priceCents, 560);
    products.set('Limón', fresh);
    const sold = await cashier.post<CheckoutResponse>('/api/sales', { items: [line('Limón', 500, 'SCALE')], payments: [cashPay(280)] });
    assert.equal(sold.body.sale.items[0]?.unitPriceCents, 560);
  });

  it('una compra suma stock (si se controla), actualiza el costo y descuenta de la caja si se paga con ella', async () => {
    const cebollaBefore = await stockOf('Cebolla roja');
    const arrozBefore = await stockOf('Arroz Costeño 1 kg');
    const cashBefore = (await owner.get<CashCurrentResponse>('/api/cash/current')).body.session!.expectedCashCents;
    const res = await cashier.post('/api/stock-entries', {
      supplier: 'Mercado mayorista',
      paidFromCash: true,
      items: [
        { productId: products.get('Cebolla roja')!.id, quantity: 10, unitCostCents: 250 },
        { productId: products.get('Arroz Costeño 1 kg')!.id, quantity: 12, unitCostCents: 400 },
      ],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.totalCents, 2500 + 4800);
    assert.equal(await stockOf('Cebolla roja'), cebollaBefore, 'la cebolla no controla stock: solo cambia el costo');
    assert.equal(await stockOf('Arroz Costeño 1 kg'), arrozBefore + 12);
    const cebolla = (await owner.get<ApiProduct[]>('/api/products')).body.find((p) => p.name === 'Cebolla roja')!;
    assert.equal(cebolla.costCents, 250);
    const cashAfter = (await owner.get<CashCurrentResponse>('/api/cash/current')).body.session!.expectedCashCents;
    assert.equal(cashAfter, cashBefore - 7300);
    const priceChange = await cashier.post('/api/stock-entries', {
      items: [{ productId: products.get('Cebolla roja')!.id, quantity: 1, unitCostCents: 250, newPriceCents: 400 }],
    });
    assert.equal(priceChange.status, 400, 'un cajero no puede cambiar precios desde una compra');
  });

  it('la merma registra la pérdida al costo y descuenta stock solo si se controla', async () => {
    const before = await stockOf('Palta fuerte');
    const res = await cashier.post('/api/waste', { productId: products.get('Palta fuerte')!.id, quantity: 0.5, reason: 'Demasiado madura' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.lossCents, Math.round((products.get('Palta fuerte')!.costCents! * 0.5)));
    assert.equal(await stockOf('Palta fuerte'), before, 'la palta no controla stock');

    const lecheBefore = await stockOf('Leche Gloria evaporada tarro azul');
    const leche = await cashier.post('/api/waste', { productId: products.get('Leche Gloria evaporada tarro azul')!.id, quantity: 1, reason: 'Lata abollada' });
    assert.equal(leche.status, 201, JSON.stringify(leche.body));
    assert.equal(await stockOf('Leche Gloria evaporada tarro azul'), lecheBefore - 1);
  });

  it('sube una foto propia: valida que sea imagen de verdad y la sirve', async () => {
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const id = products.get('Camote')!.id;
    const ok = await owner.post<ApiProduct>(`/api/products/${id}/image`, { dataUrl: png });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.match(ok.body.imageUrl ?? '', /^\/uploads\/products\/\d+-\d+\.png$/);
    const served = await fetch(app.baseUrl + ok.body.imageUrl);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/png');

    const fake = `data:image/png;base64,${Buffer.from('esto no es una imagen').toString('base64')}`;
    const bad = await owner.post(`/api/products/${id}/image`, { dataUrl: fake });
    assert.equal(bad.status, 400);
    assert.equal((await cashier.post(`/api/products/${id}/image`, { dataUrl: png })).status, 403);
  });

  it('crea productos por peso con PLU y código automáticos', async () => {
    const category = (await owner.get<CatalogResponse>('/api/catalog')).body.categories.find((c) => c.name === 'Frutas y Verduras')!;
    const res = await owner.post<ApiProduct>('/api/products', {
      name: 'Uva italia',
      categoryId: category.id,
      saleType: 'WEIGHT',
      priceCents: 900,
      costCents: 600,
      aliases: ['uvas'],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.ok(res.body.pluCode && res.body.pluCode > 18);
    assert.match(res.body.barcode ?? '', /^PLU\d{3}$/);
    assert.equal(res.body.trackStock, false, 'lo que se pesa no controla stock por defecto');
    const dup = await owner.post('/api/products', { name: 'Otra uva', categoryId: category.id, saleType: 'WEIGHT', priceCents: 1, costCents: 1, barcode: res.body.barcode });
    assert.equal(dup.status, 409, 'código de barras repetido');
  });
});

describe('WhatsApp y pedidos', () => {
  const SECRET = 'secreto-de-prueba';

  it('simula un mensaje de un casero, lo interpreta y lo convierte en pedido', async () => {
    const sim = await cashier.post('/api/whatsapp/simulate', {
      fromPhone: '988 777 666',
      text: 'Hola buenos días, 1 kg de papa, 2 leches gloria, medio de tomate, S/2 de limón y 10 panes. Gracias',
    });
    assert.equal(sim.status, 201, JSON.stringify(sim.body));
    assert.equal(sim.body.customer?.name, 'Casero de prueba', 'lo reconoce por el teléfono');
    assert.equal(sim.body.parsed.items.length, 5);
    assert.deepEqual(sim.body.parsed.unmatched, []);

    const items = sim.body.parsed.items.map((i: { productId: number; quantityMilli: number; captureMethod: string }) => ({
      productId: i.productId,
      quantityMilli: i.quantityMilli,
      captureMethod: i.captureMethod,
      ...(i.captureMethod === 'BY_AMOUNT' && i.quantityMilli === 400 ? { amountCents: 200 } : {}),
    }));
    // El limón cambió a S/ 5.60 en la prueba anterior: S/ 2.00 ya no son 0.400 kg, por eso se pasa por monto.
    const converted = await cashier.post<ApiSale>(`/api/whatsapp/messages/${sim.body.id}/convert`, { items, pickupAt: new Date(Date.now() + 3_600_000).toISOString() });
    assert.equal(converted.status, 201, JSON.stringify(converted.body));
    assert.equal(converted.body.status, 'PREORDER');
    assert.equal(converted.body.origin, 'WHATSAPP');
    assert.equal(converted.body.customer?.name, 'Casero de prueba');

    const again = await cashier.post(`/api/whatsapp/messages/${sim.body.id}/convert`, { items });
    assert.equal(again.status, 409, 'el mensaje ya fue atendido');

    const orders = (await cashier.get<ApiSale[]>('/api/orders')).body;
    assert.ok(orders.some((o) => o.id === converted.body.id));

    // Se arma la bolsa y luego se cobra con "un clic" (cobrar con el saleId del pedido).
    await cashier.post(`/api/orders/${converted.body.id}/prepared`, { prepared: true });
    const total = converted.body.totalCents;
    const paid = await cashier.post<CheckoutResponse>('/api/sales', {
      saleId: converted.body.id,
      customerId: converted.body.customer?.id,
      items: converted.body.items.map((i) => ({ productId: i.productId, quantityMilli: i.quantityMilli, captureMethod: i.captureMethod, ...(i.captureMethod === 'BY_AMOUNT' ? { amountCents: i.subtotalCents } : {}) })),
      payments: [{ method: 'YAPE', amountCents: total }],
    });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    assert.ok(!(await cashier.get<ApiSale[]>('/api/orders')).body.some((o) => o.id === converted.body.id));
  });

  it('el webhook de Meta exige configuración, valida la firma y no duplica mensajes', async () => {
    delete process.env.WHATSAPP_VERIFY_TOKEN;
    delete process.env.WHATSAPP_APP_SECRET;
    const anonymous = new Client(app.baseUrl);
    assert.equal((await anonymous.get('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1')).status, 503);

    process.env.WHATSAPP_VERIFY_TOKEN = 'mi-token';
    process.env.WHATSAPP_APP_SECRET = SECRET;
    const verify = await anonymous.get('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=mi-token&hub.challenge=12345');
    assert.equal(verify.status, 200);
    assert.equal(verify.body, 12345);
    assert.equal((await anonymous.get('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=1')).status, 403);

    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ wa_id: '51999000003', profile: { name: 'Maribel' } }],
                messages: [{ id: 'wamid.PRUEBA1', from: '51999000003', type: 'text', text: { body: '2 panes y 1 kilo de zanahoria' } }],
              },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(payload);
    const sign = (body: string) => `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;
    const send = (signature: string) =>
      fetch(`${app.baseUrl}/api/whatsapp/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature }, body: raw });

    assert.equal((await send('sha256=firma-falsa')).status, 403);
    assert.equal((await send(sign(raw))).status, 200);
    assert.equal((await send(sign(raw))).status, 200, 'Meta reintenta: se responde 200 sin duplicar');

    const messages = (await cashier.get<Array<{ text: string; simulated: boolean; customer: { name: string } | null }>>('/api/whatsapp/messages')).body;
    const received = messages.filter((m) => m.text === '2 panes y 1 kilo de zanahoria');
    assert.equal(received.length, 1);
    assert.equal(received[0]?.simulated, false);
    assert.match(received[0]?.customer?.name ?? '', /Maribel/, 'asocia el casero por el teléfono');

    delete process.env.WHATSAPP_VERIFY_TOKEN;
    delete process.env.WHATSAPP_APP_SECRET;
  });
});

describe('caja y reportes', () => {
  it('el resumen de caja cuadra con las ventas hechas', async () => {
    const before = (await owner.get<CashCurrentResponse>('/api/cash/current')).body.session!;
    const sale = await cashier.post<CheckoutResponse>('/api/sales', {
      items: [line('Arroz Costeño 1 kg', 2000), line('Azúcar rubia 1 kg', 1000)],
      payments: [cashPay(1000, 2000), { method: 'PLIN', amountCents: 490 }], // 2 × 5.20 + 4.50 = S/ 14.90
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    const after = (await owner.get<CashCurrentResponse>('/api/cash/current')).body.session!;
    assert.equal(after.cashSalesCents - before.cashSalesCents, 1000);
    assert.equal(after.plinCents - before.plinCents, 490);
    assert.equal(after.expectedCashCents - before.expectedCashCents, 1000);
    assert.equal(after.tickets - before.tickets, 1);
    assert.equal(after.revenueCents - before.revenueCents, 1490);
    assert.ok(after.profitCents - before.profitCents > 0 && after.profitCents - before.profitCents < 1490);
    assert.ok(after.unverifiedDigital > before.unverifiedDigital);
  });

  it('los reportes suman exactamente lo que hay en la base', async () => {
    const report = (await owner.get<ReportSummary>('/api/reports/summary')).body;
    const today = report.to;
    const from30 = new Date(Date.parse(today) - 29 * 86_400_000).toISOString().slice(0, 10);
    const r30 = (await owner.get<ReportSummary>(`/api/reports/summary?from=${from30}&to=${today}`)).body;

    const [row] = await app.prisma.$queryRaw<Array<{ revenue: number; tickets: number }>>`
      SELECT round(coalesce(sum(total), 0) * 100)::float8 AS revenue, count(*)::int AS tickets
      FROM "Sale" WHERE status = 'COMPLETED'
        AND ("completedAt" AT TIME ZONE 'America/Lima')::date BETWEEN ${from30}::date AND ${today}::date`;
    assert.equal(r30.totals.revenueCents, row!.revenue);
    assert.equal(r30.totals.tickets, row!.tickets);
    assert.equal(r30.byDay.length, 30);
    assert.equal(r30.byDay.reduce((s, d) => s + d.revenueCents, 0), r30.totals.revenueCents);
    assert.equal(r30.byDay.reduce((s, d) => s + d.tickets, 0), r30.totals.tickets);
    assert.equal(r30.byHour.reduce((s, h) => s + h.tickets, 0), r30.totals.tickets);
    assert.equal(r30.byPayment.reduce((s, p) => s + p.amountCents, 0), r30.totals.revenueCents, 'los pagos suman las ventas');
    assert.ok(r30.totals.profitCents > 0 && r30.totals.profitCents < r30.totals.revenueCents);
    assert.ok(r30.topProducts.length === 10);
    assert.ok(r30.topProducts[0]!.revenueCents >= r30.topProducts[9]!.revenueCents);
    assert.equal((await owner.get('/api/reports/summary?from=2026-12-31&to=2026-01-01')).status, 400);
    assert.equal((await owner.get('/api/reports/summary?from=hoy')).status, 400);
  });

  it('movimientos de efectivo: no se puede sacar más de lo que hay', async () => {
    const cash = (await owner.get<CashCurrentResponse>('/api/cash/current')).body.session!;
    const tooMuch = await cashier.post('/api/cash/movements', { type: 'OUT', amountCents: cash.expectedCashCents + 100, reason: 'Pago de luz' });
    assert.equal(tooMuch.status, 409);
    const ok = await cashier.post<CashCurrentResponse>('/api/cash/movements', { type: 'OUT', amountCents: 500, reason: 'Pago al panadero' });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.session!.expectedCashCents, cash.expectedCashCents - 500);
  });

  it('cierra la caja con diferencia, impide vender cerrada y permite abrir otra', async () => {
    const open = (await owner.get<CashCurrentResponse>('/api/cash/current')).body.session!;
    assert.equal((await cashier.post('/api/cash/open', { openingCents: 5000 })).status, 409, 'ya hay una caja abierta');

    const closed = await cashier.post('/api/cash/close', { countedCents: open.expectedCashCents - 150, notes: 'Faltó sencillo' });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.status, 'CLOSED');
    assert.equal(closed.body.differenceCents, -150);
    assert.equal(closed.body.expectedCashCents, open.expectedCashCents);

    const blocked = await cashier.post('/api/sales', { items: [line('Pan francés', 1000)], payments: [cashPay(20)] });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'NO_CASH_SESSION');
    assert.equal((await owner.get<CashCurrentResponse>('/api/cash/current')).body.session, null);
    assert.equal((await cashier.post('/api/cash/close', { countedCents: 0 })).status, 409);

    const reopened = await cashier.post<CashCurrentResponse>('/api/cash/open', { openingCents: 8000 });
    assert.equal(reopened.status, 201);
    assert.equal(reopened.body.session?.openingCents, 8000);
    assert.equal(reopened.body.session?.tickets, 0);
    const sessions = (await owner.get<Array<{ sessionId: number }>>('/api/cash/sessions')).body;
    assert.ok(sessions.some((s) => s.sessionId === open.sessionId));
  });
});

describe('categorías nuevas y compañía del producto', () => {
  it('solo la dueña crea categorías; el nombre no se repite (sin importar mayúsculas) y el color se valida', async () => {
    const body = { name: 'Gaseosas de prueba', defaultSaleType: 'UNIT', color: '#2563EB' };
    assert.equal((await cashier.post('/api/categories', body)).status, 403);
    const ok = await owner.post<ApiCategory>('/api/categories', body);
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.name, 'Gaseosas de prueba');
    assert.equal(ok.body.color, '#2563eb');
    assert.equal((await owner.post('/api/categories', { ...body, name: 'GASEOSAS DE PRUEBA' })).status, 400);
    assert.equal((await owner.post('/api/categories', { ...body, name: 'Otra', color: 'rojo' })).status, 400);
    const catalog = (await owner.get<CatalogResponse>('/api/catalog')).body;
    assert.ok(catalog.categories.some((c) => c.id === ok.body.id));
  });

  it('un producto guarda y devuelve marca y compañía, y se pueden borrar', async () => {
    const cat = (await owner.post<ApiCategory>('/api/categories', { name: 'Bebidas de prueba', defaultSaleType: 'UNIT', color: '#16a34a' })).body;
    const created = await owner.post<ApiProduct>('/api/products', {
      name: 'Inka Cola 600 ml de prueba',
      categoryId: cat.id,
      saleType: 'UNIT',
      priceCents: 350,
      costCents: 250,
      brand: ' Inca Kola ',
      manufacturer: 'The Coca-Cola Company',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.brand, 'Inca Kola');
    assert.equal(created.body.manufacturer, 'The Coca-Cola Company');
    const cleared = await owner.patch<ApiProduct>(`/api/products/${created.body.id}`, { manufacturer: '' });
    assert.equal(cleared.body.manufacturer, null);
    assert.equal(cleared.body.brand, 'Inca Kola');
  });
});

describe('Open Food Facts: marca y compañía', () => {
  const realFetch = globalThis.fetch;
  const offReply = (product: object | null) => {
    globalThis.fetch = (async () => new Response(JSON.stringify(product ? { status: 1, product } : { status: 0 }), { status: 200 })) as typeof fetch;
  };
  afterEach(() => { globalThis.fetch = realFetch });

  it('trae la compañía dueña (brand_owner) y la primera marca', async () => {
    const prev = process.env.PRODUCT_LOOKUP;
    delete process.env.PRODUCT_LOOKUP;
    try {
      offReply({ product_name: 'Gaseosa', brands: 'Inca Kola,Coca-Cola', brand_owner: 'The Coca-Cola Company', quantity: '600 ml' });
      const s = await lookupOpenFoodFacts('7750182000000');
      assert.equal(s?.brand, 'Inca Kola');
      assert.equal(s?.manufacturer, 'The Coca-Cola Company');
      offReply({ product_name: 'Galleta', brands: 'Field' });
      const sinDueno = await lookupOpenFoodFacts('7750182000001');
      assert.equal(sinDueno?.brand, 'Field');
      assert.equal(sinDueno?.manufacturer, null);
      offReply(null);
      assert.equal(await lookupOpenFoodFacts('7750182000002'), null);
    } finally {
      if (prev !== undefined) process.env.PRODUCT_LOOKUP = prev;
    }
  });
});

describe('registro de productos con lector de código de barras', () => {
  it('un código ya registrado devuelve el producto existente', async () => {
    const withCode = [...products.values()].find((p) => p.barcode && /^\d{6,14}$/.test(p.barcode));
    assert.ok(withCode, 'el catálogo de prueba tiene productos con EAN');
    const res = await owner.get(`/api/products/lookup/${withCode.barcode}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.existing.id, withCode.id);
    assert.equal(res.body.suggestion, null);
  });

  it('un código nuevo no se encuentra (sin internet en pruebas) y se puede registrar con foto y crédito', async () => {
    const code = '7759999000017';
    const res = await owner.get(`/api/products/lookup/${code}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.existing, null);
    assert.equal(res.body.suggestion, null);

    const created = await owner.post<ApiProduct>('/api/products', {
      name: 'Galleta nueva de prueba',
      barcode: code,
      categoryId: [...products.values()][0]!.categoryId,
      saleType: 'UNIT',
      priceCents: 150,
      costCents: 100,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const img = await owner.post<ApiProduct>(`/api/products/${created.body.id}/image`, { dataUrl: png, credit: 'Foto del empaque: Open Food Facts (CC BY-SA 3.0)' });
    assert.equal(img.status, 200, JSON.stringify(img.body));
    assert.equal(img.body.imageCredit, 'Foto del empaque: Open Food Facts (CC BY-SA 3.0)');
    assert.equal((await owner.get(`/api/products/lookup/${code}`)).body.existing.id, created.body.id);
  });

  it('una foto que ya no existe responde 404, no 500', async () => {
    assert.equal((await owner.get('/uploads/products/no-existe-123.png')).status, 404);
  });

  it('valida el código y solo la dueña puede buscar', async () => {
    assert.equal((await owner.get('/api/products/lookup/12ab')).status, 400);
    assert.equal((await owner.get('/api/products/lookup/123')).status, 400);
    assert.equal((await cashier.get('/api/products/lookup/7759999000017')).status, 403);
  });
});

describe('favoritos, más vendidos y recientes en el catálogo', () => {
  it('lo último vendido aparece primero en recientes y los más vendidos vienen ordenados', async () => {
    const pan = products.get('Pan francés')!;
    const sale = await cashier.post<CheckoutResponse>('/api/sales', { items: [line('Pan francés', 3000)], payments: [cashPay(60)] });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));

    const catalog = (await cashier.get<CatalogResponse>('/api/catalog')).body;
    assert.equal(catalog.recent[0], pan.id);
    assert.equal(new Set(catalog.recent).size, catalog.recent.length, 'recientes sin repetir');
    assert.ok(catalog.topSellers.length > 0);
    for (let i = 1; i < catalog.topSellers.length; i++) {
      assert.ok(catalog.topSellers[i - 1]!.tickets >= catalog.topSellers[i]!.tickets);
    }
    const active = new Set(catalog.products.map((p) => p.id));
    assert.ok(catalog.topSellers.every((t) => active.has(t.productId)), 'solo productos activos');
  });
});

describe('controlar stock por producto', () => {
  it('lo que se pesa no se descuenta ni avisa; al anular solo vuelve el stock controlado', async () => {
    const tomate = products.get('Tomate italiano')!;
    assert.equal(tomate.trackStock, false);
    assert.equal(products.get('Pan francés')!.trackStock, true);
    // Aunque tenga un mínimo alto, no avisa porque no se controla.
    await owner.patch(`/api/products/${tomate.id}`, { minStock: 9999 });
    const tomateBefore = await stockOf('Tomate italiano');
    const panBefore = await stockOf('Pan francés');
    const sale = await cashier.post<CheckoutResponse>('/api/sales', {
      items: [line('Tomate italiano', 800, 'SCALE'), line('Pan francés', 5000)],
      payments: [cashPay(380, 1000)], // 0.8 kg × 3.50 + 5 panes × 0.20
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    assert.ok(!sale.body.lowStock.some((l) => l.name === 'Tomate italiano'), 'no avisa stock bajo del tomate');
    assert.equal(await stockOf('Tomate italiano'), tomateBefore);
    assert.equal(await stockOf('Pan francés'), panBefore - 5);

    const cancelled = await owner.post<ApiSale>(`/api/sales/${sale.body.sale.id}/cancel`);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(await stockOf('Tomate italiano'), tomateBefore);
    assert.equal(await stockOf('Pan francés'), panBefore);

    const report = (await owner.get<ReportSummary>('/api/reports/summary')).body;
    assert.ok(!report.lowStock.some((l) => l.name === 'Tomate italiano'), 'el dashboard no lo lista como stock bajo');
  });

  it('crear por unidad controla stock por defecto; el ajuste manual exige que se controle', async () => {
    const category = (await owner.get<CatalogResponse>('/api/catalog')).body.categories.find((c) => c.defaultSaleType === 'UNIT')!;
    const res = await owner.post<ApiProduct>('/api/products', { name: 'Vela misionera', categoryId: category.id, saleType: 'UNIT', priceCents: 50, costCents: 30, stock: 10 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.trackStock, true);
    assert.equal((await owner.post('/api/stock-adjust', { productId: res.body.id, stock: 7 })).status, 200);
    assert.equal(await stockOf('Vela misionera'), 7);

    const untracked = await owner.post('/api/stock-adjust', { productId: products.get('Tomate italiano')!.id, stock: 5 });
    assert.equal(untracked.status, 400);
    assert.match(untracked.body.error, /no controla stock/);
  });
});

describe('asignar un código real a un producto existente', () => {
  it('el código queda en el producto, el lector lo encuentra y no se puede repetir en otro', async () => {
    const sal = products.get('Sal Emsal 1 kg')!;
    const realCode = '7751271000017';
    assert.ok(!(await owner.get(`/api/products/lookup/${realCode}`)).body.existing, 'antes no existe');
    const linked = await owner.patch<ApiProduct>(`/api/products/${sal.id}`, { barcode: realCode });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.equal(linked.body.barcode, realCode);
    assert.equal(linked.body.priceCents, sal.priceCents, 'no toca el precio');
    const found = await owner.get<{ existing?: ApiProduct }>(`/api/products/lookup/${realCode}`);
    assert.equal(found.body.existing?.id, sal.id);

    const other = products.get('Atún filete')!;
    const dup = await owner.patch(`/api/products/${other.id}`, { barcode: realCode });
    assert.equal(dup.status, 409);
    assert.equal((await cashier.patch(`/api/products/${sal.id}`, { barcode: '7751271000024' })).status, 403, 'solo la dueña');
  });
});

describe('seguridad: inactividad, intentos por usuario y quién movió el dinero', () => {
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60 * 1000);

  async function ensureCashOpen() {
    const current = (await owner.get<CashCurrentResponse>('/api/cash/current')).body;
    if (!current.session) assert.equal((await cashier.post('/api/cash/open', { openingCents: 10_000 })).status, 201);
  }

  it('la sesión de la dueña se cierra tras 30 min sin uso; la del cajero no', async () => {
    // El id guardado de la sesión es el sha256 del token de la cookie.
    const sessionId = (c: Client) => createHash('sha256').update(decodeURIComponent(c.cookie.split('=')[1] ?? '')).digest('hex');
    const idleFor = (c: Client, minutes: number) => app.prisma.authSession.update({ where: { id: sessionId(c) }, data: { lastSeenAt: minutesAgo(minutes) } });
    const dueña = new Client(app.baseUrl);
    const cajero = new Client(app.baseUrl);
    assert.equal((await dueña.login('admin', ADMIN_PASSWORD)).status, 200);
    assert.equal((await cajero.login('caja', CASHIER_PASSWORD)).status, 200);

    await idleFor(dueña, 29);
    assert.equal((await dueña.get('/api/auth/me')).status, 200, '29 min: todavía vale');
    await new Promise((r) => setTimeout(r, 50)); // deja terminar la renovación perezosa de la llamada anterior
    await idleFor(dueña, 31);
    assert.equal((await dueña.get('/api/auth/me')).status, 401, 'dueña inactiva 31 min: debe volver a ingresar');
    assert.equal(await app.prisma.authSession.count({ where: { id: sessionId(dueña) } }), 0, 'la sesión abandonada se borra');

    // El cajero trabaja todo el turno: 3 h sin consultas no lo sacan; más de 12 h sí.
    await idleFor(cajero, 180);
    assert.equal((await cajero.get('/api/auth/me')).status, 200);
    await new Promise((r) => setTimeout(r, 50));
    await idleFor(cajero, 13 * 60);
    assert.equal((await cajero.get('/api/auth/me')).status, 401, 'más de un turno sin uso sí se cierra');

    // Las otras sesiones de los mismos usuarios no se tocan.
    assert.equal((await owner.get('/api/auth/me')).status, 200);
    assert.equal((await cashier.get('/api/auth/me')).status, 200);
  });

  it('muchos intentos fallidos contra un usuario lo bloquean aunque vengan de varios equipos', async () => {
    const created = await owner.post('/api/users', { name: 'Rosa', username: 'rosa', password: 'rosa-123456', role: 'CASHIER' });
    assert.equal(created.status, 201);
    // Simula fallos desde muchas IPs (en la prueba todas las peticiones vienen de 127.0.0.1).
    for (let i = 0; i < MAX_ATTEMPTS_PER_USER; i++) recordLoginFailure('user|rosa');
    const blocked = await new Client(app.baseUrl).login('rosa', 'rosa-123456');
    assert.equal(blocked.status, 429, 'ni con la clave correcta mientras dure el bloqueo');
    assert.equal(blocked.body.code, 'TOO_MANY_ATTEMPTS');
    assert.equal((await new Client(app.baseUrl).login('admin', ADMIN_PASSWORD)).status, 200, 'los demás usuarios siguen entrando');
    clearLoginFailures('user|rosa');
    assert.equal((await new Client(app.baseUrl).login('rosa', 'rosa-123456')).status, 200);
  });

  it('cada movimiento de dinero y de mercadería guarda quién lo hizo', async () => {
    await ensureCashOpen();
    const move = await cashier.post<CashCurrentResponse>('/api/cash/movements', { type: 'OUT', amountCents: 100, reason: 'Bolsas' });
    assert.equal(move.status, 201, JSON.stringify(move.body));
    const mine = move.body.movements.find((m) => m.reason === 'Bolsas');
    assert.equal(mine?.userName, 'Cajero');

    const entry = await owner.post('/api/stock-entries', { items: [{ productId: products.get('Arroz Costeño 1 kg')!.id, quantity: 2, unitCostCents: 400 }] });
    assert.equal(entry.status, 201, JSON.stringify(entry.body));
    const entries = (await owner.get<Array<{ id: number; userName: string | null }>>('/api/stock-entries')).body;
    assert.equal(entries.find((e) => e.id === entry.body.id)?.userName, 'Dueña de la bodega');

    const waste = await cashier.post('/api/waste', { productId: products.get('Palta fuerte')!.id, quantity: 0.2, reason: 'Golpeada' });
    assert.equal(waste.status, 201);
    const wastes = (await owner.get<Array<{ id: number; userName: string | null }>>('/api/waste')).body;
    assert.equal(wastes.find((w) => w.id === waste.body.id)?.userName, 'Cajero');

    const casero = (await owner.post('/api/customers', { name: 'Casera auditoría', creditLimitCents: 5000 })).body;
    const fiado = await cashier.post('/api/sales', { customerId: casero.id, items: [line('Pan francés', 10_000)], payments: [{ method: 'FIADO', amountCents: 200 }] });
    assert.equal(fiado.status, 201, JSON.stringify(fiado.body));
    assert.equal((await cashier.post(`/api/customers/${casero.id}/payments`, { method: 'CASH', amountCents: 100 })).status, 201);
    const detail = (await owner.get(`/api/customers/${casero.id}`)).body;
    assert.equal(detail.abonos[0].userName, 'Cajero');
  });

  it('el Yape revisado queda con el nombre de quien lo revisó', async () => {
    await ensureCashOpen();
    const sale = await cashier.post<CheckoutResponse>('/api/sales', { items: [line('Pan francés', 10_000)], payments: [{ method: 'YAPE', amountCents: 200 }] });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    const payment = await app.prisma.salePayment.findFirstOrThrow({ where: { saleId: sale.body.sale.id } });
    assert.equal(payment.verifiedById, null);

    assert.equal((await cashier.patch(`/api/payments/${payment.id}/verify`, { verified: true })).status, 200);
    const cajeroId = (await app.prisma.user.findUniqueOrThrow({ where: { username: 'caja' } })).id;
    assert.equal((await app.prisma.salePayment.findUniqueOrThrow({ where: { id: payment.id } })).verifiedById, cajeroId);
    await cashier.patch(`/api/payments/${payment.id}/verify`, { verified: false });
    assert.equal((await app.prisma.salePayment.findUniqueOrThrow({ where: { id: payment.id } })).verifiedById, null);

    const all = await owner.post<{ verified: number }>('/api/cash/verify-all');
    assert.ok(all.body.verified >= 1);
    const ownerId = (await app.prisma.user.findUniqueOrThrow({ where: { username: 'admin' } })).id;
    assert.equal((await app.prisma.salePayment.findUniqueOrThrow({ where: { id: payment.id } })).verifiedById, ownerId);
  });

  it('el estado de los respaldos lo ve solo la dueña y avisa si falló', async () => {
    const previous = process.env.BACKUP_DIR;
    const dir = await mkdtemp(join(tmpdir(), 'bodega-respaldos-'));
    try {
      delete process.env.BACKUP_DIR;
      assert.deepEqual((await owner.get('/api/backup/status')).body, { configured: false, last: null });
      assert.equal((await cashier.get('/api/backup/status')).status, 403);

      process.env.BACKUP_DIR = dir;
      assert.deepEqual((await owner.get('/api/backup/status')).body, { configured: true, last: null });
      const run = { at: '2026-12-03T08:00:00Z', ok: false, folder: '2026-12-03_0300', sizeKb: 12, cloud: false, error: 'Falló en: subir a la nube' };
      await writeFile(join(dir, 'ultimo-respaldo.json'), JSON.stringify(run));
      assert.deepEqual((await owner.get('/api/backup/status')).body, { configured: true, last: run });
    } finally {
      if (previous === undefined) delete process.env.BACKUP_DIR;
      else process.env.BACKUP_DIR = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
