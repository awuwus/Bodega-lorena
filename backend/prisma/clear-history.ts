/**
 * Borra el historial de movimientos y deja el catálogo listo para empezar de verdad.
 *
 *   npm run db:clear-history            -> solo muestra lo que se borraría
 *   npm run db:clear-history -- --yes   -> lo borra
 *
 * Borra: ventas, pagos, cajas y movimientos, caseros y fiados, mensajes de WhatsApp,
 * compras, merma, historial de precios y el correlativo de tickets.
 * Conserva: categorías, productos (con su stock), packs, usuarios, sesiones y ajustes.
 */
import { createPrismaClient } from '../src/db.ts';

const prisma = createPrismaClient();

// Orden de hijos a padres; igual se usa CASCADE dentro de la misma sentencia.
const TABLES = [
  'SaleItem',
  'SalePayment',
  'WhatsAppMessage',
  'Sale',
  'CashMovement',
  'CustomerPayment',
  'CashSession',
  'Customer',
  'StockEntryItem',
  'StockEntry',
  'WasteRecord',
  'PriceHistory',
  'Counter',
] as const;

const KEPT = ['Category', 'Product', 'PackComponent', 'User', 'StoreSettings'] as const;

async function counts(tables: readonly string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of tables) {
    const [row] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM "${t}"`);
    out[t] = row?.n ?? 0;
  }
  return out;
}

async function main(): Promise<void> {
  const before = await counts(TABLES);
  console.log('Se borrará:');
  console.table(before);
  console.log('Se conserva:');
  console.table(await counts(KEPT));

  if (!process.argv.includes('--yes')) {
    console.log('\nNo se borró nada. Para borrar de verdad: npm run db:clear-history -- --yes');
    return;
  }

  const list = TABLES.map((t) => `"${t}"`).join(', ');
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  });

  const after = await counts([...TABLES, ...KEPT]);
  console.log('\n✔ Historial borrado. Quedó así:');
  console.table(after);
  console.log('Recuerda abrir la caja antes de vender.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
