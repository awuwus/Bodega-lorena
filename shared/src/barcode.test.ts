import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEan13,
  decodePrepackBarcode,
  ean13CheckDigit,
  encodePrepackBarcode,
  isValidEan13,
  parsePluBarcode,
  pluBarcode,
} from './barcode.ts';

test('dígito verificador EAN-13 con ejemplos conocidos', () => {
  assert.equal(ean13CheckDigit('400638133393'), 1);
  assert.equal(ean13CheckDigit('590123412345'), 7);
  assert.equal(buildEan13('590123412345'), '5901234123457');
});

test('valida y rechaza EAN-13', () => {
  assert.equal(isValidEan13('4006381333931'), true);
  assert.equal(isValidEan13('4006381333932'), false);
  assert.equal(isValidEan13('PLU001'), false);
  assert.equal(isValidEan13('400638133393'), false);
});

test('etiqueta de bolsa pre-pesada: ida y vuelta', () => {
  const code = encodePrepackBarcode(1, 1.0);
  assert.equal(code.length, 13);
  assert.ok(code.startsWith('2100001'));
  assert.ok(isValidEan13(code));
  assert.deepEqual(decodePrepackBarcode(code), { pluCode: 1, grams: 1000, weightKg: 1 });

  const half = encodePrepackBarcode(15, 0.512);
  assert.deepEqual(decodePrepackBarcode(half), { pluCode: 15, grams: 512, weightKg: 0.512 });
});

test('una etiqueta de otro prefijo o un EAN de abarrote no se lee como bolsa', () => {
  assert.equal(decodePrepackBarcode('5901234123457'), null);
  assert.equal(decodePrepackBarcode(encodePrepackBarcode(1, 1, '22')), null);
  assert.ok(decodePrepackBarcode(encodePrepackBarcode(1, 1, '22'), '22'));
});

test('rechaza pesos y PLU fuera de rango', () => {
  assert.throws(() => encodePrepackBarcode(0, 1));
  assert.throws(() => encodePrepackBarcode(1, 0));
  assert.throws(() => encodePrepackBarcode(1, 100));
  assert.throws(() => encodePrepackBarcode(1, 1, '31'));
});

test('PLU interno de la hoja plastificada', () => {
  assert.equal(pluBarcode(1), 'PLU001');
  assert.equal(pluBarcode(15), 'PLU015');
  assert.equal(parsePluBarcode('PLU007'), 7);
  assert.equal(parsePluBarcode('plu012'), 12);
  assert.equal(parsePluBarcode('PLU000'), null);
  assert.equal(parsePluBarcode('7750000000000'), null);
});
