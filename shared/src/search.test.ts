import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_PACKS, DEMO_UNIT_PRODUCTS, DEMO_WEIGHT_PRODUCTS } from './demo-catalog.ts';
import { toCents } from './money.ts';
import { matchScore, normalize, searchProducts } from './search.ts';

/** Catálogo en el orden del POS: primero lo de acceso rápido de frescos. */
const catalog = [
  ...DEMO_WEIGHT_PRODUCTS.map((p) => ({ ...p, barcode: null as string | null })),
  ...DEMO_UNIT_PRODUCTS.map((p, i) => ({
    ...p,
    barcode: `7759900000${String(i + 1).padStart(3, '0')}`,
  })),
  ...DEMO_PACKS.map((p) => ({ ...p, barcode: p.code })),
];

const names = (query: string) => searchProducts(catalog, query, 10).map((p) => p.name);

test('normalize quita tildes, mayúsculas y signos', () => {
  assert.equal(normalize('  Ají   AMARILLO! '), 'aji amarillo');
  assert.equal(normalize('Limón'), 'limon');
  assert.equal(normalize('S/ 2.50'), 's/ 2.50');
});

test('"tomate" y "papa" encuentran los productos típicos primero', () => {
  assert.equal(names('tomate')[0], 'Tomate italiano');
  assert.equal(names('papa')[0], 'Papa blanca');
  assert.deepEqual(names('papa').slice(0, 2), ['Papa blanca', 'Papa amarilla']);
});

test('ignora tildes y mayúsculas', () => {
  assert.equal(names('LIMON')[0], 'Limón');
  assert.equal(names('aji')[0], 'Ají amarillo');
  assert.equal(names('platano')[0], 'Plátano de seda');
});

test('los alias encuentran el producto: "inka", "leche", "gaseosa"', () => {
  assert.equal(names('inka')[0], 'Inca Kola 500 ml');
  assert.equal(names('leche')[0], 'Leche Gloria evaporada tarro azul');
  assert.ok(names('gaseosa').includes('Coca-Cola 1.5 L'));
  assert.ok(names('gaseosa').includes('Inca Kola 500 ml'));
});

test('"gloria" muestra todos los productos Gloria', () => {
  const gloria = names('gloria');
  assert.ok(gloria.includes('Leche Gloria evaporada tarro azul'));
  assert.ok(gloria.includes('Mantequilla Gloria'));
  assert.ok(gloria.includes('Yogurt Gloria 1 L'));
});

test('varias palabras deben coincidir todas', () => {
  assert.equal(names('leche glo')[0], 'Leche Gloria evaporada tarro azul');
  assert.deepEqual(names('tomate gloria'), []);
});

test('busca por código de barras y PLU', () => {
  assert.equal(names('7759900000001')[0], 'Leche Gloria evaporada tarro azul');
  assert.equal(names('PCK002')[0], 'Pack Aderezo Básico');
});

test('sin coincidencias y consulta vacía', () => {
  assert.deepEqual(names('xyz'), []);
  assert.deepEqual(names(''), []);
  assert.equal(matchScore(catalog[0]!, ''), 0);
});

test('los precios del catálogo son válidos', () => {
  for (const p of catalog.filter((x) => 'price' in x)) {
    assert.ok(toCents(p.price) > 0, p.name);
  }
});
