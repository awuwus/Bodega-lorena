import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_PACKS, DEMO_UNIT_PRODUCTS, DEMO_WEIGHT_PRODUCTS } from './demo-catalog.ts';
import { toCents } from './money.ts';
import { parseOrderText, type ParsableProduct } from './order-parser.ts';

type P = ParsableProduct & { slug: string };

const catalog: P[] = [
  ...DEMO_WEIGHT_PRODUCTS,
  ...DEMO_UNIT_PRODUCTS,
  ...DEMO_PACKS.map((p) => ({ ...p, saleType: 'PACK' as const })),
].map((p, index) => ({
  id: index + 1,
  slug: p.slug,
  name: p.name,
  aliases: p.aliases,
  saleType: p.saleType,
  priceCents: toCents(p.price),
  sellByAmount: 'sellByAmount' in p ? Boolean(p.sellByAmount) : false,
}));

const parse = (text: string) => parseOrderText(text, catalog);
const summary = (text: string) =>
  parse(text).items.map((i) => `${i.product.slug}:${i.quantityMilli}:${i.subtotalCents}`);

test('el mensaje de ejemplo del pedido completo', () => {
  const order = parse('1 kg de papa, 2 leches gloria, medio de tomate, S/2 de limón, 10 panes');
  assert.deepEqual(order.unmatched, []);
  assert.deepEqual(
    order.items.map((i) => [i.product.slug, i.quantityMilli, i.subtotalCents, i.method]),
    [
      ['papa-blanca', 1000, 250, 'MANUAL_WEIGHT'],
      ['leche-gloria', 2000, 840, 'BUTTON'],
      ['tomate-italiano', 500, 175, 'MANUAL_WEIGHT'],
      ['limon', 400, 200, 'BY_AMOUNT'],
      ['pan-frances', 10_000, 200, 'BUTTON'],
    ],
  );
});

test('saludos, cortesía y "y" como separador', () => {
  const order = parse('Hola buenos días, quiero 1 kg de cebolla y 2 kilos de zanahoria por favor. Gracias!');
  assert.deepEqual(order.unmatched, []);
  assert.deepEqual(order.items.map((i) => [i.product.slug, i.quantityMilli]), [
    ['cebolla-roja', 1000],
    ['zanahoria', 2000],
  ]);
});

test('pesos en gramos, fracciones y "kilo y medio"', () => {
  assert.deepEqual(summary('250 g de ajo'), ['ajo:250:300']);
  assert.deepEqual(summary('1/2 kilo de camote'), ['camote:500:125']);
  assert.deepEqual(summary('medio kilo de papa amarilla'), ['papa-amarilla:500:240']);
  assert.deepEqual(summary('un cuarto de kilo de ajo'), ['ajo:250:300']);
  assert.deepEqual(summary('kilo y medio de papa'), ['papa-blanca:1500:375']);
  assert.deepEqual(summary('1,5 kg de tomate'), ['tomate-italiano:1500:525']);
});

test('por monto: "S/ 2 de limón" en kilos y "S/ 2 de pan" en unidades', () => {
  assert.deepEqual(summary('S/ 2 de limon'), ['limon:400:200']);
  assert.deepEqual(summary('3 soles de tomate'), ['tomate-italiano:857:300']);
  assert.deepEqual(summary('S/2 de pan'), ['pan-frances:10000:200']);
});

test('plurales y alias: panes, limones, huevos, inka', () => {
  assert.deepEqual(summary('10 panes, 6 huevos'), ['pan-frances:10000:200', 'huevos:6000:360']);
  assert.deepEqual(summary('2 inka'), ['inca-kola:2000:560']);
  assert.deepEqual(summary('media docena de huevos'), ['huevos:6000:360']);
  assert.deepEqual(summary('una docena de huevos'), ['huevos:12000:720']);
});

test('producto por peso sin cantidad: queda pendiente de pesar', () => {
  const order = parse('tomate y cebolla');
  assert.equal(order.items.length, 2);
  for (const item of order.items) {
    assert.equal(item.quantityMilli, null);
    assert.equal(item.subtotalCents, null);
    assert.match(item.note ?? '', /peso/i);
  }
});

test('unidad sin cantidad = 1; packs se piden por nombre', () => {
  assert.deepEqual(summary('arroz costeño'), ['arroz-costeno:1000:520']);
  assert.deepEqual(summary('1 pack de sopa, 2 pack ensalada'), [
    'pack-sopa:1000:300',
    'pack-ensalada:2000:800',
  ]);
});

test('lo que no se entiende queda como no reconocido', () => {
  const order = parse('2 leches gloria, un unicornio, 1 kg de papa');
  assert.deepEqual(order.items.map((i) => i.product.slug), ['leche-gloria', 'papa-blanca']);
  assert.deepEqual(order.unmatched, ['un unicornio']);
});

test('avisa cuando dos productos son igual de probables', () => {
  const order = parse('1 kg de papa');
  assert.equal(order.items[0]?.product.slug, 'papa-blanca');
  assert.deepEqual(order.items[0]?.alternatives.map((p) => p.slug), ['papa-amarilla']);
  assert.match(order.items[0]?.note ?? '', /papa blanca o papa amarilla/i);
});

test('mensaje vacío o solo saludos no produce ítems', () => {
  assert.deepEqual(parse(''), { items: [], unmatched: [] });
  assert.deepEqual(parse('Hola, buenos días'), { items: [], unmatched: [] });
});
