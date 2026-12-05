import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRounding,
  centsToDecimal,
  formatSoles,
  lineSubtotalCents,
  marginPercent,
  milliToDecimal,
  toCents,
  toMilli,
  unitsForAmount,
  weightForAmountMilli,
} from './money.ts';

test('conversión a céntimos y milésimas sin errores de coma flotante', () => {
  assert.equal(toCents('4.20'), 420);
  assert.equal(toCents(1.005), 101);
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(toCents(-0.05), -5);
  assert.equal(toMilli('0.250'), 250);
  assert.equal(toMilli(0.512), 512);
  assert.equal(centsToDecimal(-5), '-0.05');
  assert.equal(milliToDecimal(250), '0.250');
});

test('subtotal de línea redondeado al céntimo', () => {
  assert.equal(lineSubtotalCents(512, 300), 154); // 0.512 kg × S/ 3.00 = 1.536
  assert.equal(lineSubtotalCents(255, 500), 128); // 0.255 kg × S/ 5.00 = 1.275 -> 1.28
  assert.equal(lineSubtotalCents(10_000, 20), 200); // 10 panes × S/ 0.20
  assert.equal(lineSubtotalCents(488, 350), 171); // 0.488 × 3.50 = 1.708
});

test('redondeo del total a múltiplos de S/ 0.10', () => {
  assert.deepEqual(applyRounding(437), { totalCents: 430, adjustmentCents: -7 });
  assert.deepEqual(applyRounding(430), { totalCents: 430, adjustmentCents: 0 });
  assert.deepEqual(applyRounding(437, 10, 'NEAREST'), { totalCents: 440, adjustmentCents: 3 });
  assert.deepEqual(applyRounding(435, 10, 'NEAREST'), { totalCents: 440, adjustmentCents: 5 });
  assert.deepEqual(applyRounding(0), { totalCents: 0, adjustmentCents: 0 });
});

test('venta por monto: S/ 2 de limón y S/ 2 de pan', () => {
  assert.equal(weightForAmountMilli(200, 500), 400);
  assert.equal(weightForAmountMilli(100, 300), 333);
  assert.equal(unitsForAmount(200, 20), 10);
  assert.equal(unitsForAmount(200, 25), 8);
});

test('margen y formato', () => {
  assert.equal(marginPercent(180, 250), 28);
  assert.equal(marginPercent(300, 250), -20);
  assert.equal(marginPercent(100, 0), null);
  assert.equal(formatSoles(420), 'S/ 4.20');
  assert.equal(formatSoles(-7), '-S/ 0.07');
});
