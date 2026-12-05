// Genera scripts/productos-pesados.sql a partir del catálogo de demostración (shared/src/demo-catalog.ts).
//   npx tsx scripts/gen-productos-pesados.mts
import { readFileSync, writeFileSync } from 'node:fs';
import { DEMO_CATEGORIES, DEMO_WEIGHT_PRODUCTS, pluBarcode } from '../shared/src/index.ts';

const manifest = JSON.parse(readFileSync('frontend/public/img/products/manifest.json', 'utf8')) as Record<string, { file: string; credit: string }>;
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const arr = (a: string[]) => `ARRAY[${a.map(q).join(', ')}]::text[]`;

const cats = [DEMO_CATEGORIES.fv, DEMO_CATEGORIES.menestras];
const rows = DEMO_WEIGHT_PRODUCTS.map((p) => {
  const img = manifest[p.slug];
  const cat = p.category === 'fv' ? 'fv' : 'menestras';
  return `  (${q(p.name)}, ${arr(p.aliases)}, ${q(p.icon)}, ${q(pluBarcode(p.plu as number))}, ${p.plu}, ${q(DEMO_CATEGORIES[cat].name)}, ${p.cost}, ${p.price}, ${p.stock}, ${p.min}, ${p.quick ?? false}, ${p.quickOrder}, ${img ? q('/img/products/' + img.file) : 'NULL'}, ${img ? q(img.credit) : 'NULL'})`;
});

const sql = `-- Productos que se pesan (frutas, verduras y menestras a granel) con los precios de la demostración.
-- Generado por scripts/gen-productos-pesados.mts desde shared/src/demo-catalog.ts: no lo edites a mano.
--
-- Es SEGURO correrlo varias veces: no cambia ni duplica lo que ya existe (si ya tienes "Papa blanca"
-- con otro precio, se respeta el tuyo). Solo agrega lo que falta.
--
--   Portainer:  Containers → ...-db-1 → Console → /bin/sh, y luego:
--               psql -U bodega -d bodega
--               y pega todo este archivo (o:  psql -U bodega -d bodega -f /ruta/productos-pesados.sql)
--   En tu PC:   psql "postgresql://bodega:CLAVE@localhost:5432/bodega" -f scripts/productos-pesados.sql
--
-- Precios y costos son por kilo, en soles. Edítalos después en Inventario si cambian.
-- No controlan stock (trackStock = false): lo del mercado no se registra al comprar.

BEGIN;

INSERT INTO "Category" ("name", "defaultSaleType", "color", "sortOrder") VALUES
${cats.map((c) => `  (${q(c.name)}, 'WEIGHT', ${q(c.color)}, ${c.sortOrder})`).join(',\n')}
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "Product"
  ("name", "aliases", "icon", "barcode", "pluCode", "categoryId", "saleType", "costPrice", "price",
   "stockQuantity", "minStockAlert", "trackStock", "isQuickAccess", "quickAccessOrder", "imageUrl", "imageCredit", "updatedAt")
SELECT v.name, v.aliases, v.icon, v.barcode, v.plu, c."id", 'WEIGHT', v.cost, v.price,
       v.stock, v.min, false, v.quick, v.qorder, v.image, v.credit, now()
FROM (VALUES
${rows.join(',\n')}
) AS v(name, aliases, icon, barcode, plu, cat, cost, price, stock, min, quick, qorder, image, credit)
JOIN "Category" c ON c."name" = v.cat
WHERE NOT EXISTS (SELECT 1 FROM "Product" p WHERE p."barcode" = v.barcode OR p."pluCode" = v.plu);

COMMIT;

-- Resultado: lo que quedó cargado
SELECT "pluCode" AS plu, "name" AS producto, "price" AS "precio_kg", "costPrice" AS "costo_kg", "isActive" AS activo
FROM "Product" WHERE "saleType" = 'WEIGHT' ORDER BY "pluCode";
`;
writeFileSync('scripts/productos-pesados.sql', sql);
console.log('listo:', rows.length, 'productos');
