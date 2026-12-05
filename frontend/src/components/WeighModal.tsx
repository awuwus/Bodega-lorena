import { lineSubtotalCents, toMilli, weightForAmountMilli, type ApiProduct, type ApiSettings } from '@bodega/shared';
import { Scale, Usb, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cn, formatSoles } from '../lib/format';
import { useScale } from '../lib/scale';
import { Button, ProductImage } from './ui';

export type WeighResult = { kind: 'weight'; milli: number; method: 'SCALE' | 'MANUAL_WEIGHT' } | { kind: 'amount'; cents: number };

// Tras agregar un peso, no se vuelve a agregar solo hasta que la balanza quede vacía
// (así no se duplica mientras la bolsa sigue encima). Se vigila aunque el modal esté cerrado.
let blockedUntilEmpty = false;
useScale.subscribe((s) => {
  if (s.weightKg < 0.01) blockedUntilEmpty = false;
});

const QUICK_KG = [0.25, 0.5, 0.75, 1];
const QUICK_AMOUNTS = [100, 200, 300, 500, 1000, 2000];

export function WeighModal({ product, settings, onAdd, onClose }: { product: ApiProduct; settings: ApiSettings; onAdd: (r: WeighResult) => void; onClose: () => void }) {
  const scale = useScale();
  const onAddRef = useRef(onAdd);
  onAddRef.current = onAdd;
  const [mode, setMode] = useState<'weight' | 'amount'>('weight');
  const [manualKg, setManualKg] = useState('');
  const [amount, setAmount] = useState('');

  const net = Math.max(0, Math.round((scale.weightKg - settings.bagTareKg) * 1000) / 1000);
  const manual = manualKg !== '' ? Number(manualKg.replace(',', '.')) : null;
  const usingManual = manual !== null && Number.isFinite(manual);
  const kg = usingManual ? Math.round((manual as number) * 1000) / 1000 : net;
  const milli = toMilli(kg);
  const subtotal = milli > 0 ? lineSubtotalCents(milli, product.priceCents) : 0;

  const amountCents = Math.round(Number(amount.replace(',', '.')) * 100) || 0;
  const amountMilli = amountCents > 0 && product.priceCents > 0 ? weightForAmountMilli(amountCents, product.priceCents) : 0;

  // Auto-agregar: el peso lleva `scaleStableMs` sin moverse y pasa el mínimo.
  const canAuto = mode === 'weight' && !usingManual && settings.scaleAutoAdd && net >= settings.scaleMinWeightKg && !blockedUntilEmpty;
  // Cuenta desde que el peso quedó quieto (tolera temblores de ±5 g); si ya estaba quieto, agrega enseguida.
  const remainingMs = scale.stableSince === null ? null : Math.max(0, scale.stableSince + settings.scaleStableMs - Date.now());
  useEffect(() => {
    if (!canAuto || scale.stableSince === null) return;
    const wait = Math.max(0, scale.stableSince + settings.scaleStableMs - Date.now());
    const timer = setTimeout(() => {
      const current = useScale.getState();
      if (blockedUntilEmpty || current.stableSince === null) return;
      const kgNow = Math.max(0, Math.round((current.weightKg - settings.bagTareKg) * 1000) / 1000);
      if (kgNow < settings.scaleMinWeightKg) return;
      blockedUntilEmpty = true;
      onAddRef.current({ kind: 'weight', milli: toMilli(kgNow), method: 'SCALE' });
    }, wait);
    return () => clearTimeout(timer);
  }, [canAuto, scale.stableSince, settings.scaleStableMs, settings.bagTareKg, settings.scaleMinWeightKg]);

  const unit = useMemo(() => formatSoles(product.priceCents), [product.priceCents]);

  function addWeight() {
    if (milli <= 0 || subtotal <= 0) return;
    blockedUntilEmpty = true;
    onAdd({ kind: 'weight', milli, method: usingManual ? 'MANUAL_WEIGHT' : 'SCALE' });
  }
  function addAmount() {
    if (amountMilli > 0) onAdd({ kind: 'amount', cents: amountCents });
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Enter') (mode === 'weight' ? addWeight : addAmount)();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-3" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pop grid max-h-full w-full max-w-3xl overflow-hidden rounded-3xl bg-white shadow-2xl md:grid-cols-[260px_1fr]">
        <div className="flex flex-col items-center justify-center gap-2 bg-brand-50 p-5 text-center">
          <ProductImage imageUrl={product.imageUrl} icon={product.icon} name={product.name} className="h-44 w-44 rounded-2xl" />
          <h2 className="text-2xl font-extrabold text-stone-800">{product.name}</h2>
          <p className="text-xl font-bold text-brand-700">
            {unit} <span className="text-base font-semibold text-stone-500">por kilo</span>
          </p>
        </div>

        <div className="scroll-thin flex flex-col gap-4 overflow-y-auto p-5">
          <div className="flex items-center justify-between">
            <div className="flex rounded-xl bg-stone-100 p-1">
              {(['weight', 'amount'] as const).map((m) => (
                <button key={m} onClick={() => setMode(m)} className={cn('rounded-lg px-4 py-2 font-semibold', mode === m ? 'bg-white shadow text-brand-700' : 'text-stone-500')}>
                  {m === 'weight' ? '⚖️ Por peso' : '💵 Por monto'}
                </button>
              ))}
            </div>
            <button onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full text-stone-500 hover:bg-stone-100" aria-label="Cerrar">
              <X size={22} />
            </button>
          </div>

          {mode === 'weight' ? (
            <>
              <div className="rounded-2xl bg-stone-900 p-4 text-center text-white">
                <div className="text-sm text-stone-400">{usingManual ? 'Peso escrito a mano' : scale.source === 'serial' ? 'Balanza conectada' : 'Balanza (simulador)'}</div>
                <div className="tabular text-6xl font-extrabold tracking-tight">
                  {kg.toFixed(3)} <span className="text-3xl text-stone-400">kg</span>
                </div>
                <div className="tabular mt-1 text-3xl font-bold text-brand-500">{formatSoles(subtotal)}</div>
                {canAuto && (
                  <div className="mx-auto mt-3 h-2 w-3/4 overflow-hidden rounded-full bg-stone-700">
                    {remainingMs !== null && (
                      <div key={scale.stableSince} className="h-full origin-left bg-brand-500" style={{ animation: `grow ${remainingMs}ms linear forwards` }} />
                    )}
                  </div>
                )}
                {canAuto && <div className="mt-1 text-xs text-stone-400">{remainingMs === null ? 'El peso se está moviendo…' : 'Peso quieto: se agrega solo'}</div>}
                {!usingManual && blockedUntilEmpty && net > 0 && <div className="mt-1 text-xs text-amber-300">Retira la bolsa anterior para pesar otra</div>}
                {!usingManual && net === 0 && <div className="mt-2 text-sm text-stone-400">Pon la bolsa en la balanza</div>}
              </div>

              <div className="grid grid-cols-4 gap-2">
                {QUICK_KG.map((q) => (
                  <button key={q} onClick={() => setManualKg(String(q))} className={cn('rounded-xl border-2 py-3 text-lg font-bold', manual === q ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-200 hover:bg-stone-50')}>
                    {q === 0.25 ? '¼' : q === 0.5 ? '½' : q === 0.75 ? '¾' : '1'} kg
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={manualKg}
                  onChange={(e) => setManualKg(e.target.value.replace(/[^\d.,]/g, ''))}
                  inputMode="decimal"
                  placeholder="Escribir peso en kg (ej. 1.350)"
                  className="h-12 flex-1 rounded-xl border border-stone-300 px-3 text-lg outline-none focus:border-brand-600"
                />
                {usingManual && (
                  <Button onClick={() => setManualKg('')} variant="secondary">
                    Usar balanza
                  </Button>
                )}
              </div>

              {scale.source === 'sim' && !usingManual && (
                <div className="rounded-2xl border border-dashed border-stone-300 p-3">
                  <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-stone-600">
                    <Scale size={16} /> Simulador de balanza
                  </div>
                  <input type="range" min={0} max={5} step={0.005} value={scale.weightKg} onChange={(e) => scale.setSim(Number(e.target.value))} className="w-full accent-green-600" />
                  <div className="mt-1 flex flex-wrap gap-2">
                    {[0.1, 0.25, 0.5, 1].map((d) => (
                      <button key={d} onClick={() => scale.setSim(scale.weightKg + d)} className="rounded-lg bg-stone-100 px-3 py-1.5 text-sm font-semibold hover:bg-stone-200">
                        +{d} kg
                      </button>
                    ))}
                    <button onClick={() => scale.setSim(0)} className="rounded-lg bg-stone-100 px-3 py-1.5 text-sm font-semibold hover:bg-stone-200">
                      Vaciar
                    </button>
                    {scale.serialSupported && (
                      <button onClick={() => void scale.connect()} className="ml-auto flex items-center gap-1 rounded-lg bg-stone-800 px-3 py-1.5 text-sm font-semibold text-white">
                        <Usb size={14} /> Conectar balanza
                      </button>
                    )}
                  </div>
                  {settings.bagTareKg > 0 && <p className="mt-1 text-xs text-stone-400">Se descuenta el peso de la bolsa ({settings.bagTareKg.toFixed(3)} kg).</p>}
                </div>
              )}
              {scale.error && <p className="text-sm font-semibold text-red-600">{scale.error}</p>}

              <Button variant="primary" size="lg" onClick={addWeight} disabled={subtotal <= 0}>
                Agregar {kg > 0 ? `${kg.toFixed(3)} kg` : ''} · {formatSoles(subtotal)}
              </Button>
            </>
          ) : (
            <>
              <div className="rounded-2xl bg-stone-900 p-4 text-center text-white">
                <div className="text-sm text-stone-400">El cliente pide</div>
                <div className="tabular text-6xl font-extrabold">{formatSoles(amountCents)}</div>
                <div className="mt-1 text-xl font-bold text-brand-500">{amountMilli > 0 ? `≈ ${(amountMilli / 1000).toFixed(3)} kg` : 'Elige o escribe un monto'}</div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {QUICK_AMOUNTS.map((c) => (
                  <button key={c} onClick={() => setAmount(String(c / 100))} className={cn('rounded-xl border-2 py-3 text-xl font-bold', amountCents === c ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-200 hover:bg-stone-50')}>
                    S/ {c / 100}
                  </button>
                ))}
              </div>
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))}
                inputMode="decimal"
                placeholder="Otro monto en soles"
                className="h-12 rounded-xl border border-stone-300 px-3 text-lg outline-none focus:border-brand-600"
              />
              <Button variant="primary" size="lg" onClick={addAmount} disabled={amountMilli <= 0}>
                Agregar {formatSoles(amountCents)} de {product.name.toLowerCase()}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Venta por monto para productos por unidad (pan, huevos). */
export function UnitAmountModal({ product, onAdd, onClose }: { product: ApiProduct; onAdd: (cents: number) => void; onClose: () => void }) {
  const [amount, setAmount] = useState('');
  const cents = Math.round(Number(amount.replace(',', '.')) * 100) || 0;
  const units = cents > 0 && product.priceCents > 0 ? Math.floor(cents / product.priceCents) : 0;
  const spent = units * product.priceCents;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-3" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pop w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl">
        <div className="flex items-center gap-4">
          <ProductImage imageUrl={product.imageUrl} icon={product.icon} name={product.name} className="h-24 w-24 rounded-2xl" />
          <div className="flex-1">
            <h2 className="text-2xl font-extrabold">{product.name}</h2>
            <p className="font-semibold text-brand-700">{formatSoles(product.priceCents)} c/u · por monto</p>
          </div>
          <button onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full text-stone-500 hover:bg-stone-100">
            <X size={22} />
          </button>
        </div>
        <div className="mt-4 rounded-2xl bg-stone-900 p-4 text-center text-white">
          <div className="tabular text-5xl font-extrabold">{units} <span className="text-2xl text-stone-400">unidades</span></div>
          <div className="mt-1 text-stone-400">{cents > 0 ? `${formatSoles(spent)}${cents - spent > 0 ? ` · sobran ${formatSoles(cents - spent)}` : ''}` : 'Elige un monto'}</div>
        </div>
        <div className="mt-3 grid grid-cols-4 gap-2">
          {[50, 100, 200, 500].map((c) => (
            <button key={c} onClick={() => setAmount(String(c / 100))} className={cn('rounded-xl border-2 py-3 text-lg font-bold', cents === c ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-200 hover:bg-stone-50')}>
              S/ {c / 100}
            </button>
          ))}
        </div>
        <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" placeholder="Otro monto" autoFocus onKeyDown={(e) => e.key === 'Enter' && units > 0 && onAdd(cents)} className="mt-3 h-12 w-full rounded-xl border border-stone-300 px-3 text-lg outline-none focus:border-brand-600" />
        <Button variant="primary" size="lg" className="mt-3 w-full" disabled={units < 1} onClick={() => onAdd(cents)}>
          Agregar {units} · {formatSoles(spent)}
        </Button>
      </div>
    </div>
  );
}
