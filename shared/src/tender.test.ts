import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTenderStats, classifyTender, minimalPayments, rankTenders, tenderSamplesFor } from './tender.ts';

const amounts = (total: number, stats?: Parameters<typeof rankTenders>[1]) => rankTenders(total, stats).map((s) => s.cents);

test('montos posibles con billetes y monedas del Perú, sin piezas de sobra', () => {
  // S/ 15.50: 10+5+1 = 16 y 10+5+2 = 17 sirven; 18 no (10+5+2+1 tiene un sol de sobra).
  const a = minimalPayments(1550);
  for (const v of [1600, 1700, 2000, 5000]) assert.ok(a.includes(v), a.join());
  assert.ok(!a.includes(1800) && !a.includes(1550), a.join());
  // S/ 12: 13 y 14 no (10+2 ya es exacto); 15 = 10+5 sí.
  const b = minimalPayments(1200);
  assert.ok(b.includes(1500) && b.includes(2000), b.join());
  assert.ok(!b.includes(1300) && !b.includes(1400), b.join());
  assert.ok(b.every((v) => v % 100 === 0), 'sin céntimos si el total es entero');
});

test('las monedas de céntimos solo entran cuando el total tiene céntimos', () => {
  const a = minimalPayments(1060);
  assert.ok(a.includes(1070), `10.60 → 10.70 (10 + 0.50 + 0.20): ${a.join()}`);
  assert.deepEqual(classifyTender(1060, 1070), { CENTS_50: 1 });
  assert.deepEqual(classifyTender(1810, 1850), { CENTS_50: 1 });
  assert.deepEqual(classifyTender(1810, 1820), { CENTS_SMALL: 1 });
  assert.ok(minimalPayments(1000).every((v) => v % 100 === 0));
  // S/ 18.10: los 18 soles justos + una moneda de 20 o de 50 céntimos.
  const b = minimalPayments(1810);
  assert.ok(b.includes(1820) && b.includes(1850), b.join());
  assert.ok(!b.includes(1830) && !b.includes(1860), `0.20+0.10 o 0.50+0.10 tienen una moneda de sobra: ${b.join()}`);
});

test('completa céntimos con hasta 4 monedas, sin ninguna de sobra', () => {
  const a = minimalPayments(2670);
  assert.ok(a.includes(2680), `26.70 → 26.80 (cuatro de 0.20): ${a.join()}`);
  assert.ok(!a.includes(2690), `0.50+0.20+0.20 tiene una de 0.20 de sobra para 26.70: ${a.join()}`);
  assert.ok(minimalPayments(2650).includes(2660), '26.50 → 26.60 (tres de 0.20)');
  assert.ok(minimalPayments(2680).includes(2690), '26.80 → 26.90 (0.50+0.20+0.20)');
  assert.deepEqual(classifyTender(2670, 2680), { CENTS_SMALL: 1 }, 'cuatro de 0.20 no llevan moneda de 50');
  assert.deepEqual(classifyTender(2680, 2690), { CENTS_50: 1 });
  assert.deepEqual(classifyTender(1060, 1070), { CENTS_50: 1 });
});

test('S/ 18.10 sugiere 18.50, 19, 20 y 50; 18.20 queda entre los demás montos posibles', () => {
  assert.deepEqual([...amounts(1810)].sort((x, y) => x - y), [1850, 1900, 2000, 5000]);
  assert.ok(rankTenders(1810, null, Infinity).some((s) => s.cents === 1820));
});

test('si en la bodega pagan S/ 18.10 con 18.20, el 18.20 sube a los principales', () => {
  const stats = buildTenderStats(Array.from({ length: 30 }, () => ({ totalCents: 1810, tenderedCents: 1820 })));
  assert.ok(amounts(1810, stats).includes(1820), amounts(1810, stats).join());
});

test('sin historia: S/ 15.50 sugiere 16, 17, 20 y 50', () => {
  assert.deepEqual([...amounts(1550)].sort((x, y) => x - y), [1600, 1700, 2000, 5000]);
});

test('sin historia: S/ 12 sugiere 15 y 20 (no 13); S/ 4.90 sugiere 5, 10 y 20; S/ 10.60 incluye 11', () => {
  const a = amounts(1200);
  assert.ok(a.includes(1500) && a.includes(2000), a.join());
  assert.ok(!a.includes(1200) && !a.includes(1300), a.join());
  assert.equal(a[0], 2000, 'lo más típico para S/ 12 es pagar con 20');
  const b = amounts(490);
  for (const v of [500, 1000, 2000]) assert.ok(b.includes(v), b.join());
  assert.ok(amounts(1060).includes(1100), amounts(1060).join());
});

test('los montos son únicos, mayores que el total y como máximo 4', () => {
  for (const total of [10, 490, 1000, 1230, 2000, 4590, 9990, 15000]) {
    const a = amounts(total);
    assert.ok(a.length <= 4);
    assert.equal(new Set(a).size, a.length);
    assert.ok(a.every((v) => v > total), `${total}: ${a.join()}`);
  }
  assert.deepEqual(amounts(0), []);
});

test('las probabilidades suman como máximo 1 y van de mayor a menor', () => {
  const r = rankTenders(1230, null, 10);
  const sum = r.reduce((s, x) => s + x.probability, 0);
  assert.ok(sum > 0 && sum <= 1, String(sum));
  for (let i = 1; i < r.length; i++) assert.ok(r[i - 1]!.probability >= r[i]!.probability);
});

test('classifyTender reconoce la costumbre de cada pago', () => {
  assert.deepEqual(classifyTender(1200, 1500), { UP_5: 1 });
  assert.deepEqual(classifyTender(1200, 2000), { UP_10: 0.5, UP_20: 0.5 });
  assert.deepEqual(classifyTender(1550, 1700), { COINS: 1 }, '15.50 pagado con 17 = completar con monedas');
  assert.deepEqual(classifyTender(1200, 1700), { OTHER: 1 }, '17 para 12 tiene piezas de sobra');
  assert.equal(classifyTender(1200, 1200), null, 'el exacto no cuenta');
  assert.equal(classifyTender(1200, 1000), null);
});

test('aprende de la bodega: si en S/ 10–20 casi todos pagan con 50, el 50 sube al primer lugar', () => {
  const history = Array.from({ length: 40 }, (_, i) => ({ totalCents: 1100 + i * 10, tenderedCents: 5000 }));
  const stats = buildTenderStats(history);
  assert.equal(stats.samples, 40);
  assert.equal(tenderSamplesFor(1200, stats), 40);
  assert.equal(tenderSamplesFor(300, stats), 0, 'otro tramo no tiene historia');
  assert.equal(amounts(1200, stats)[0], 5000);
  assert.equal(amounts(300, stats)[0], amounts(300)[0], 'el tramo sin historia sigue con los pesos iniciales');
});

test('aprende pagos con céntimos: si pagan 10.60 con 10.70, el 10.70 aparece', () => {
  const stats = buildTenderStats(Array.from({ length: 30 }, () => ({ totalCents: 1060, tenderedCents: 1070 })));
  assert.equal(amounts(1060, stats)[0], 1070, amounts(1060, stats).join());
});
