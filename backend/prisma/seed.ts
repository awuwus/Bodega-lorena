/**
 * Datos de demostración de una bodega peruana.
 *
 *   npm run db:seed          -> carga los datos si la base está vacía
 *   npm run db:seed:force    -> BORRA TODO y vuelve a cargar los datos
 *
 * Crea: 18 frescos y granos (PLU001-PLU018), 18 abarrotes con EAN-13 de ejemplo,
 * 3 packs, 3 caseros, 2 usuarios, 30 días de ventas y cajas, una caja abierta hoy,
 * un pedido de WhatsApp por armar, una venta en espera y mensajes sin leer.
 *
 * Contraseñas: SEED_ADMIN_PASSWORD / SEED_CASHIER_PASSWORD. Si no existen se
 * generan al azar y se muestran UNA sola vez al terminar.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEMO_CATEGORIES,
  DEMO_PACKS,
  DEMO_PRICE_CHANGES,
  DEMO_UNIT_PRODUCTS,
  DEMO_WEIGHT_PRODUCTS,
  applyRounding,
  buildEan13,
  centsToDecimal,
  encodePrepackBarcode,
  lineSubtotalCents,
  milliToDecimal,
  pluBarcode,
  toCents,
  toMilli,
  unitsForAmount,
  weightForAmountMilli,
  type DemoCategoryKey,
} from '@bodega/shared';
import { createPrismaClient } from '../src/db.ts';
import { hashPassword, randomPassword } from '../src/lib/password.ts';
import { limaInstant } from '../src/lib/lima.ts';
import type { ItemCaptureMethod } from '../src/generated/prisma/client.ts';
import { seedHistory, type SeedProduct } from './seed-history.ts';

const prisma = createPrismaClient();
const FORCE = process.argv.includes('--force');
const NOW = new Date();

const here = dirname(fileURLToPath(import.meta.url));
const IMAGES_DIR = resolve(here, '../../frontend/public/img/products');

interface ImageManifest {
  [slug: string]: { file: string; credit: string };
}

async function readManifest(): Promise<ImageManifest> {
  try {
    return JSON.parse(await readFile(resolve(IMAGES_DIR, 'manifest.json'), 'utf8')) as ImageManifest;
  } catch {
    console.warn('(aviso) No se encontró frontend/public/img/products/manifest.json: los productos usarán su emoji.');
    return {};
  }
}

async function wipeDatabase(): Promise<void> {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

// ───────────────────────────── Catálogo ─────────────────────────────

async function seedCatalog(manifest: ImageManifest): Promise<Map<string, SeedProduct>> {
  const categoryIds = {} as Record<DemoCategoryKey, number>;
  for (const [key, data] of Object.entries(DEMO_CATEGORIES) as Array<[DemoCategoryKey, (typeof DEMO_CATEGORIES)[DemoCategoryKey]]>) {
    categoryIds[key] = (await prisma.category.create({ data })).id;
  }

  const bySlug = new Map<string, SeedProduct>();
  const image = (slug: string) => ({
    imageUrl: manifest[slug] ? `/img/products/${manifest[slug].file}` : null,
    imageCredit: manifest[slug]?.credit ?? null,
  });

  for (const p of DEMO_WEIGHT_PRODUCTS) {
    const row = await prisma.product.create({
      data: {
        name: p.name,
        aliases: p.aliases,
        icon: p.icon,
        barcode: pluBarcode(p.plu as number),
        pluCode: p.plu,
        categoryId: categoryIds[p.category],
        saleType: 'WEIGHT',
        costPrice: p.cost,
        price: p.price,
        // Lo del mercado no se registra al comprar: no se controla su stock.
        trackStock: false,
        stockQuantity: p.stock,
        minStockAlert: p.min,
        isQuickAccess: p.quick ?? false,
        quickAccessOrder: p.quickOrder,
        ...image(p.slug),
      },
    });
    bySlug.set(p.slug, { id: row.id, slug: p.slug, name: p.name, saleType: 'WEIGHT', priceCents: toCents(p.price), costCents: toCents(p.cost), plu: p.plu });
  }

  for (const p of DEMO_UNIT_PRODUCTS) {
    const row = await prisma.product.create({
      data: {
        name: p.name,
        aliases: p.aliases,
        icon: p.icon,
        barcode: buildEan13(`775990000${String(p.seq).padStart(3, '0')}`),
        categoryId: categoryIds[p.category],
        saleType: 'UNIT',
        costPrice: p.cost,
        price: p.price,
        stockQuantity: p.stock,
        minStockAlert: p.min,
        isQuickAccess: p.quick ?? false,
        quickAccessOrder: p.quickOrder,
        sellByAmount: p.sellByAmount ?? false,
        ...image(p.slug),
      },
    });
    bySlug.set(p.slug, { id: row.id, slug: p.slug, name: p.name, saleType: 'UNIT', priceCents: toCents(p.price), costCents: toCents(p.cost) });
  }

  const byName = new Map([...bySlug.values()].map((p) => [p.name, p]));
  const component = (name: string): SeedProduct => {
    const found = byName.get(name);
    if (!found) throw new Error(`Componente de pack no encontrado en el seed: ${name}`);
    return found;
  };
  for (const [index, pack] of DEMO_PACKS.entries()) {
    const costCents = pack.components.reduce(
      (sum, [name, qty]) => sum + lineSubtotalCents(toMilli(qty), component(name).costCents),
      0,
    );
    const row = await prisma.product.create({
      data: {
        name: pack.name,
        aliases: pack.aliases,
        icon: pack.icon,
        barcode: pack.code,
        categoryId: categoryIds.packs,
        saleType: 'PACK',
        costPrice: centsToDecimal(costCents),
        price: pack.price,
        isQuickAccess: true,
        quickAccessOrder: index + 1,
        ...image(pack.slug),
        packComponents: {
          create: pack.components.map(([name, qty]) => ({ productId: component(name).id, quantity: qty })),
        },
      },
    });
    bySlug.set(pack.slug, { id: row.id, slug: pack.slug, name: pack.name, saleType: 'PACK', priceCents: toCents(pack.price), costCents });
  }

  // Cambios de precio de hace 3 días, tras ir al mercado mayorista.
  for (const change of DEMO_PRICE_CHANGES) {
    const product = byName.get(change.name);
    if (!product) continue;
    await prisma.priceHistory.create({
      data: {
        productId: product.id,
        oldCost: change.oldCost,
        newCost: centsToDecimal(product.costCents),
        oldPrice: change.oldPrice,
        newPrice: centsToDecimal(product.priceCents),
        source: 'BULK_EDIT',
        changedAt: limaInstant(3, 5 * 60 + 45, NOW),
      },
    });
  }
  return bySlug;
}

// ───────────────────────────── Personas y ajustes ─────────────────────────────

async function seedUsers() {
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || randomPassword();
  const cashierPassword = process.env.SEED_CASHIER_PASSWORD || randomPassword();
  const admin = await prisma.user.create({
    data: { name: 'Dueña de la bodega', username: 'admin', passwordHash: await hashPassword(adminPassword), role: 'OWNER' },
  });
  const cashier = await prisma.user.create({
    data: { name: 'Cajero', username: 'caja', passwordHash: await hashPassword(cashierPassword), role: 'CASHIER' },
  });
  return { admin, cashier, adminPassword, cashierPassword };
}

async function seedCustomers() {
  const rosa = await prisma.customer.create({
    data: { name: 'Rosa Quispe (Doña Rosa)', phone: '999 000 001', creditLimit: '150.00', notes: 'Casera de todos los días. Paga los sábados.' },
  });
  const juan = await prisma.customer.create({
    data: { name: 'Juan Carlos Huamán (taxista)', phone: '999 000 002', creditLimit: '80.00', notes: 'Paga a fin de quincena.' },
  });
  const mari = await prisma.customer.create({
    data: { name: 'Maribel Torres (vecina del 2.º piso)', phone: '999 000 003', creditLimit: '50.00' },
  });
  return [rosa, juan, mari];
}

async function seedSettings(): Promise<void> {
  await prisma.storeSettings.create({
    data: {
      id: 1,
      storeName: 'Bodega Lorena',
      ticketFooter: '¡Gracias por su compra, vecino!',
      ticketWidthMm: 58,
      roundingEnabled: true,
      roundingMode: 'DOWN',
      roundingStep: '0.10',
      scaleAutoAdd: true,
      scaleStableMs: 600,
      scaleMinWeightKg: '0.010',
      bagTareKg: '0.000',
      prepackPrefix: '21',
      yapePhone: '999 999 999',
      plinPhone: '999 999 999',
    },
  });
}

// ───────────────────────────── Pedidos de hoy ─────────────────────────────

type ItemSpec =
  | { slug: string; qty: string; method: ItemCaptureMethod }
  | { slug: string; amount: string; method: 'BY_AMOUNT' };

function buildItems(products: Map<string, SeedProduct>, specs: ItemSpec[]) {
  let subtotalCents = 0;
  const items = specs.map((spec) => {
    const product = products.get(spec.slug);
    if (!product) throw new Error(`Producto no encontrado: ${spec.slug}`);
    let quantityMilli: number;
    let lineCents: number;
    if ('amount' in spec) {
      const amountCents = toCents(spec.amount);
      if (product.saleType === 'WEIGHT') {
        quantityMilli = weightForAmountMilli(amountCents, product.priceCents);
        lineCents = amountCents;
      } else {
        const units = unitsForAmount(amountCents, product.priceCents);
        quantityMilli = units * 1000;
        lineCents = units * product.priceCents;
      }
    } else {
      quantityMilli = toMilli(spec.qty);
      lineCents = lineSubtotalCents(quantityMilli, product.priceCents);
    }
    subtotalCents += lineCents;
    return {
      productId: product.id,
      productNameSnapshot: product.name,
      saleTypeSnapshot: product.saleType,
      quantity: milliToDecimal(quantityMilli),
      unitPriceSnapshot: centsToDecimal(product.priceCents),
      unitCostSnapshot: centsToDecimal(product.costCents),
      subtotal: centsToDecimal(lineCents),
      captureMethod: spec.method,
    };
  });
  const { totalCents, adjustmentCents } = applyRounding(subtotalCents, 10, 'DOWN');
  return { items, subtotalCents, totalCents, adjustmentCents };
}

const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

async function seedTodayExtras(
  products: Map<string, SeedProduct>,
  customers: Awaited<ReturnType<typeof seedCustomers>>,
  cashierId: number,
): Promise<void> {
  const [rosa, juan, mari] = customers as [(typeof customers)[number], (typeof customers)[number], (typeof customers)[number]];

  // Pedido de Doña Rosa por WhatsApp, armado y listo para recoger mañana.
  const preorderBuilt = buildItems(products, [
    { slug: 'pan-frances', amount: '2.00', method: 'BY_AMOUNT' },
    { slug: 'leche-gloria', qty: '2', method: 'BUTTON' },
    { slug: 'tomate-italiano', qty: '0.500', method: 'MANUAL_WEIGHT' },
    { slug: 'cebolla-roja', qty: '0.500', method: 'MANUAL_WEIGHT' },
  ]);
  const preorder = await prisma.sale.create({
    data: {
      status: 'PREORDER',
      origin: 'WHATSAPP',
      customerId: rosa.id,
      userId: cashierId,
      label: 'Pedido WhatsApp · Doña Rosa',
      notes: 'Tomates no tan maduros, son para ensalada',
      pickupAt: limaInstant(-1, 7 * 60 + 30, NOW),
      preparedAt: minutesAgo(30),
      subtotal: centsToDecimal(preorderBuilt.subtotalCents),
      roundingAdjustment: centsToDecimal(preorderBuilt.adjustmentCents),
      total: centsToDecimal(preorderBuilt.totalCents),
      createdAt: minutesAgo(45),
      items: { create: preorderBuilt.items },
    },
  });

  // Una venta en espera: la señora fue a buscar otra cosa al pasillo.
  const pausedBuilt = buildItems(products, [
    { slug: 'tomate-italiano', qty: '0.750', method: 'SCALE' },
    { slug: 'arroz-costeno', qty: '1', method: 'BARCODE' },
    { slug: 'aceite-primor', qty: '1', method: 'BARCODE' },
  ]);
  await prisma.sale.create({
    data: {
      status: 'PAUSED',
      origin: 'COUNTER',
      userId: cashierId,
      label: 'Señora de polo rojo',
      subtotal: centsToDecimal(pausedBuilt.subtotalCents),
      roundingAdjustment: centsToDecimal(pausedBuilt.adjustmentCents),
      total: centsToDecimal(pausedBuilt.totalCents),
      createdAt: minutesAgo(6),
      items: { create: pausedBuilt.items },
    },
  });

  // Mensajes de WhatsApp (el teléfono va con código de país: 51 + 9 dígitos).
  await prisma.whatsAppMessage.createMany({
    data: [
      {
        fromPhone: '51999000001',
        fromName: 'Rosa Quispe',
        text: 'Buenas noches! Para mañana temprano: 2 pan, 2 leches gloria, medio kilo de tomate y medio de cebolla roja porfa. Paso a las 7:30',
        receivedAt: minutesAgo(52),
        status: 'CONVERTED',
        simulated: true,
        customerId: rosa.id,
        saleId: preorder.id,
        waMessageId: 'seed-wamid-0001',
      },
      {
        fromPhone: '51999000002',
        fromName: 'Juan Carlos',
        text: 'Hola buenos días, para mañana temprano: 1 kg de papa, 2 leches gloria, medio de tomate, S/2 de limón y 10 panes. Gracias',
        receivedAt: minutesAgo(25),
        status: 'NEW',
        simulated: true,
        customerId: juan.id,
        waMessageId: 'seed-wamid-0002',
      },
      {
        fromPhone: '51999000003',
        fromName: 'Maribel',
        text: 'Buenas! me manda 3 panes y 1 kilo de cebolla roja porfa',
        receivedAt: minutesAgo(12),
        status: 'NEW',
        simulated: true,
        customerId: mari.id,
        waMessageId: 'seed-wamid-0003',
      },
      {
        fromPhone: '51987654321',
        fromName: 'Cliente nuevo',
        text: 'Hola, tienen huevos? y cuánto cuesta el aceite?',
        receivedAt: minutesAgo(5),
        status: 'NEW',
        simulated: true,
        waMessageId: 'seed-wamid-0004',
      },
    ],
  });
}

// ───────────────────────────── Main ─────────────────────────────

async function main(): Promise<void> {
  const existing = await prisma.product.count();
  if (existing > 0 && !FORCE) {
    console.error(
      `La base ya tiene ${existing} productos; no se cargaron datos de prueba.\n` +
        'Para BORRAR TODO y recargar los datos de prueba: npm run db:seed:force',
    );
    process.exitCode = 1;
    return;
  }

  await wipeDatabase();
  const manifest = await readManifest();
  const products = await seedCatalog(manifest);
  const users = await seedUsers();
  const customers = await seedCustomers();
  await seedSettings();

  const history = await seedHistory({
    prisma,
    products,
    customers: customers.map((c) => ({ id: c.id, name: c.name, limitCents: toCents(c.creditLimit.toFixed(2)) })),
    cashierId: users.cashier.id,
    adminId: users.admin.id,
    now: NOW,
  });
  for (const [customerId, debtCents] of history.debts) {
    await prisma.customer.update({ where: { id: customerId }, data: { currentDebt: centsToDecimal(debtCents) } });
  }
  await prisma.counter.create({ data: { key: 'ticket', value: history.lastTicket } });
  await seedTodayExtras(products, customers, users.cashier.id);

  const withImage = await prisma.product.count({ where: { imageUrl: { not: null } } });
  console.log('✔ Datos de demostración cargados');
  console.log(`  · ${products.size} productos (${withImage} con imagen): ${DEMO_WEIGHT_PRODUCTS.length} por peso, ${DEMO_UNIT_PRODUCTS.length} por unidad, ${DEMO_PACKS.length} packs`);
  console.log(`  · ${customers.length} caseros para fiados`);
  console.log(`  · ${history.sessions} cajas y ${history.sales} ventas en 30 días (caja de hoy abierta)`);
  console.log('  · 1 pedido de WhatsApp por recoger, 1 venta en espera y 3 mensajes sin atender');
  console.log('\nCuentas (guárdalas: no se vuelven a mostrar):');
  console.log(`  · admin  (dueña)  contraseña: ${users.adminPassword}`);
  console.log(`  · caja   (cajero) contraseña: ${users.cashierPassword}`);
  console.log('\nCódigos para probar el escáner:');
  console.log('  · PLU001 (papa blanca): toma el peso de la balanza');
  console.log(`  · Bolsa pre-pesada de 1 kg de papa blanca: ${encodePrepackBarcode(1, 1)}`);
  console.log('  · 7759900000018 (Leche Gloria)');
}

main()
  .catch((error: unknown) => {
    console.error('✘ Falló el seed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
