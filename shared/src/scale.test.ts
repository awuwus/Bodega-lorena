import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isStableFor, parseScaleLine, StabilityTracker } from './scale.ts';

describe('parseScaleLine', () => {
  it('entiende los formatos típicos de balanza', () => {
    assert.deepEqual(parseScaleLine('ST,GS,  0.250kg'), { kg: 0.25, flag: 'stable' });
    assert.deepEqual(parseScaleLine('US,GS, 1.205 kg'), { kg: 1.205, flag: 'unstable' });
    assert.deepEqual(parseScaleLine('  1.205 kg\r'), { kg: 1.205, flag: null });
    assert.deepEqual(parseScaleLine('0250 g'), { kg: 0.25, flag: null });
    assert.deepEqual(parseScaleLine('+001.350'), { kg: 1.35, flag: null });
    assert.deepEqual(parseScaleLine('W: 0,750 kg'), { kg: 0.75, flag: null });
    assert.deepEqual(parseScaleLine('ST,NT,+0000.512 kg'), { kg: 0.512, flag: 'stable' });
  });

  it('peso negativo cuenta como cero', () => {
    assert.deepEqual(parseScaleLine('ST,GS,-0.004kg'), { kg: 0, flag: 'stable' });
  });

  it('ignora líneas sin peso o basura', () => {
    assert.equal(parseScaleLine(''), null);
    assert.equal(parseScaleLine('\x02\x03'), null);
    assert.equal(parseScaleLine('ERROR'), null);
    assert.equal(parseScaleLine('99999999'), null);
  });
});

describe('StabilityTracker', () => {
  it('un temblor de ±2 g no reinicia el reloj', () => {
    const t = new StabilityTracker(0.005);
    assert.equal(t.push(0.5, 0), 0);
    assert.equal(t.push(0.502, 200), 0);
    assert.equal(t.push(0.498, 400), 0);
    assert.equal(t.push(0.501, 800), 0);
    assert.ok(isStableFor(0, 800, 700));
  });

  it('un cambio real (sacar un tomate) reinicia el reloj', () => {
    const t = new StabilityTracker(0.005);
    t.push(0.5, 0);
    assert.equal(t.push(0.38, 300), 300);
    assert.equal(isStableFor(300, 500, 700), false);
    assert.equal(isStableFor(300, 1000, 700), true);
  });

  it('si la balanza dice US (moviéndose) nunca está estable', () => {
    const t = new StabilityTracker();
    assert.equal(t.push(0.5, 0, 'unstable'), null);
    assert.equal(isStableFor(null, 5000, 700), false);
    assert.equal(t.push(0.5, 100, 'stable'), 100);
  });
});
