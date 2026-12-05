-- Productos que se pesan (frutas, verduras y menestras a granel) con los precios de la demostración.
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
  ('Frutas y Verduras', 'WEIGHT', '#16a34a', 1),
  ('Menestras y Granos', 'WEIGHT', '#b45309', 2)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "Product"
  ("name", "aliases", "icon", "barcode", "pluCode", "categoryId", "saleType", "costPrice", "price",
   "stockQuantity", "minStockAlert", "trackStock", "isQuickAccess", "quickAccessOrder", "imageUrl", "imageCredit", "updatedAt")
SELECT v.name, v.aliases, v.icon, v.barcode, v.plu, c."id", 'WEIGHT', v.cost, v.price,
       v.stock, v.min, false, v.quick, v.qorder, v.image, v.credit, now()
FROM (VALUES
  ('Papa blanca', ARRAY['papa', 'papas', 'papita']::text[], '🥔', 'PLU001', 1, 'Frutas y Verduras', 1.80, 2.50, 40, 8, true, 1, '/img/products/papa-blanca.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Papa amarilla', ARRAY['amarilla', 'papas amarillas']::text[], '🥔', 'PLU002', 2, 'Frutas y Verduras', 3.50, 4.80, 25, 5, true, 2, '/img/products/papa-amarilla.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT), adaptada'),
  ('Cebolla roja', ARRAY['cebolla', 'cebollas', 'cebollita']::text[], '🧅', 'PLU003', 3, 'Frutas y Verduras', 2.20, 3.00, 30, 6, true, 3, '/img/products/cebolla-roja.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT), adaptada'),
  ('Tomate italiano', ARRAY['tomate', 'tomates']::text[], '🍅', 'PLU004', 4, 'Frutas y Verduras', 2.50, 3.50, 20, 5, true, 4, '/img/products/tomate-italiano.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Limón', ARRAY['limon', 'limones', 'limoncito']::text[], '🍋', 'PLU005', 5, 'Frutas y Verduras', 3.50, 5.00, 15, 3, true, 5, '/img/products/limon.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Zanahoria', ARRAY['zanahorias']::text[], '🥕', 'PLU006', 6, 'Frutas y Verduras', 1.50, 2.20, 15, 3, true, 6, '/img/products/zanahoria.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Camote', ARRAY['camotes', 'batata']::text[], '🍠', 'PLU007', 7, 'Frutas y Verduras', 1.80, 2.50, 15, 3, true, 7, '/img/products/camote.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Ajo', ARRAY['ajos']::text[], '🧄', 'PLU008', 8, 'Frutas y Verduras', 8.00, 12.00, 3, 0.5, true, 8, '/img/products/ajo.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Choclo', ARRAY['maiz', 'choclos', 'mazorca']::text[], '🌽', 'PLU009', 9, 'Frutas y Verduras', 2.50, 3.50, 12, 3, true, 9, '/img/products/choclo.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Plátano de seda', ARRAY['platano', 'platanos', 'banana', 'bananas']::text[], '🍌', 'PLU010', 10, 'Frutas y Verduras', 2.50, 3.50, 15, 3, true, 10, '/img/products/platano-de-seda.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Mandarina', ARRAY['mandarinas']::text[], '🍊', 'PLU011', 11, 'Frutas y Verduras', 2.80, 4.00, 15, 3, true, 11, '/img/products/mandarina.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Manzana Israel', ARRAY['manzana', 'manzanas']::text[], '🍎', 'PLU012', 12, 'Frutas y Verduras', 4.00, 5.50, 10, 2, true, 12, '/img/products/manzana-israel.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Palta fuerte', ARRAY['palta', 'paltas', 'aguacate']::text[], '🥑', 'PLU013', 13, 'Frutas y Verduras', 6.00, 8.50, 10, 2, true, 13, '/img/products/palta-fuerte.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)'),
  ('Papaya', ARRAY['papayas']::text[], '🍈', 'PLU014', 14, 'Frutas y Verduras', 2.50, 3.50, 12, 3, true, 14, '/img/products/papaya.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT), adaptada'),
  ('Ají amarillo', ARRAY['aji', 'ajies']::text[], '🌶️', 'PLU015', 15, 'Frutas y Verduras', 4.00, 6.00, 4, 1, true, 15, '/img/products/aji-amarillo.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT), adaptada'),
  ('Frijol canario', ARRAY['frijol', 'frejol', 'frijoles', 'menestra']::text[], '🫘', 'PLU016', 16, 'Menestras y Granos', 7.50, 10.00, 20, 4, false, 16, '/img/products/frijol-canario.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT), adaptada'),
  ('Lentejas', ARRAY['lenteja', 'menestra']::text[], '🫘', 'PLU017', 17, 'Menestras y Granos', 6.00, 8.00, 15, 4, false, 17, '/img/products/lentejas.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT), adaptada'),
  ('Arroz a granel', ARRAY['arroz suelto', 'arroz graneado']::text[], '🍚', 'PLU018', 18, 'Menestras y Granos', 3.80, 4.80, 40, 8, false, 18, '/img/products/arroz-suelto.png', 'Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)')
) AS v(name, aliases, icon, barcode, plu, cat, cost, price, stock, min, quick, qorder, image, credit)
JOIN "Category" c ON c."name" = v.cat
WHERE NOT EXISTS (SELECT 1 FROM "Product" p WHERE p."barcode" = v.barcode OR p."pluCode" = v.plu);

COMMIT;

-- Resultado: lo que quedó cargado
SELECT "pluCode" AS plu, "name" AS producto, "price" AS "precio_kg", "costPrice" AS "costo_kg", "isActive" AS activo
FROM "Product" WHERE "saleType" = 'WEIGHT' ORDER BY "pluCode";
