import type { ApiCategory, ApiProduct } from '@bodega/shared';
import { Loader2, ScanBarcode } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { errorMessage, formatSoles } from '../lib/format';
import { beep } from '../lib/sound';
import { useToast } from '../lib/toast';
import { LinkBarcode } from './LinkBarcode';
import { ProductEditor, type ProductDraft } from './ProductEditor';
import { Modal, ProductImage } from './ui';

type Step =
  | { kind: 'scan' }
  | { kind: 'loading'; code: string }
  | { kind: 'edit'; product: ApiProduct | null; draft?: ProductDraft; found: boolean };

/**
 * Registro de productos con el lector de código de barras: se escanea, se busca si ya existe
 * (y si no, se autocompleta con Open Food Facts), se pone el precio y se guarda. Luego, el siguiente.
 */
export function BarcodeRegister({
  categories,
  products,
  onClose,
  initialCode,
  onRegistered,
}: {
  categories: ApiCategory[];
  products: ApiProduct[];
  onClose: () => void;
  /** Código ya leído (desde la pantalla de venta): salta directo a la ficha. */
  initialCode?: string;
  /** Si se pasa, se llama al guardar y el modal se cierra (uso desde Vender). */
  onRegistered?: (product: ApiProduct) => void;
}) {
  const toast = useToast();
  const [step, setStep] = useState<Step>({ kind: 'scan' });
  const [code, setCode] = useState('');
  const [done, setDone] = useState<ApiProduct[]>([]);
  // El código nuevo es de un producto que ya existe (ej. abarrote de la demo con código inventado).
  const [linking, setLinking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const lookup = useCallback(
    async (raw: string) => {
      const barcode = raw.replace(/\D/g, '');
      if (barcode.length < 6 || barcode.length > 14) {
        beep.error();
        toast('Ese código no parece un código de barras (6 a 14 números)', 'error');
        setCode('');
        return;
      }
      setStep({ kind: 'loading', code: barcode });
      try {
        const res = await api.lookupBarcode(barcode);
        if (res.existing) {
          beep.add();
          toast('Este producto ya está registrado: puedes revisarlo', 'info');
          setStep({ kind: 'edit', product: res.existing, found: true });
        } else {
          beep.add();
          const s = res.suggestion;
          setStep({
            kind: 'edit',
            product: null,
            found: Boolean(s),
            draft: { barcode, name: s?.name, imageDataUrl: s?.imageDataUrl ?? null, imageCredit: s?.imageCredit ?? null, brand: s?.brand ?? null, manufacturer: s?.manufacturer ?? null },
          });
        }
      } catch (e) {
        beep.error();
        toast(errorMessage(e), 'error');
        setStep({ kind: 'scan' });
      }
      setCode('');
    },
    [toast],
  );

  useEffect(() => {
    if (initialCode) void lookup(initialCode);
  }, [initialCode, lookup]);

  useEffect(() => {
    if (step.kind === 'scan') inputRef.current?.focus();
  }, [step.kind]);

  const backToScan = () => {
    if (initialCode) onClose();
    else setStep({ kind: 'scan' });
  };

  const finish = (saved: ApiProduct) => {
    if (onRegistered) {
      onRegistered(saved);
      onClose();
      return;
    }
    setDone((d) => [saved, ...d.filter((x) => x.id !== saved.id)].slice(0, 12));
    setStep({ kind: 'scan' });
  };

  if (step.kind === 'edit') {
    const newCode = step.product === null ? step.draft?.barcode : undefined;
    return (
      <>
        {step.product === null && !linking && (
          <div className="fixed left-1/2 top-3 z-[55] flex -translate-x-1/2 flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-2xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white shadow-lg">
            <span>{step.found ? '✨ Encontré datos en Open Food Facts: revisa el nombre y pon el precio' : 'Código nuevo: escribe el nombre y el precio'}</span>
            {newCode && (
              <button onClick={() => setLinking(true)} className="rounded-full bg-white/15 px-3 py-1 font-bold text-amber-300 hover:bg-white/25">
                ¿Ya está en la lista? Asignar este código
              </button>
            )}
          </div>
        )}
        <ProductEditor
          product={step.product}
          categories={categories}
          allProducts={products}
          initial={step.draft}
          // Con la ventana de asignar abierta, Escape solo cierra esa (no el editor de abajo).
          onClose={linking ? () => undefined : backToScan}
          onSaved={finish}
        />
        {/* Encima del editor (va después en la página). */}
        {linking && newCode && (
          <LinkBarcode
            code={newCode}
            products={products}
            onClose={() => setLinking(false)}
            onLinked={(saved) => {
              setLinking(false);
              finish(saved);
            }}
          />
        )}
      </>
    );
  }

  return (
    <Modal title="Registrar productos con el lector" onClose={onClose}>
      <div className="text-center">
        <div className="mx-auto grid h-20 w-20 place-items-center rounded-3xl bg-brand-100 text-brand-700">
          {step.kind === 'loading' ? <Loader2 size={40} className="animate-spin" /> : <ScanBarcode size={44} />}
        </div>
        <p className="mt-3 text-lg font-bold">{step.kind === 'loading' ? `Buscando ${step.code}…` : 'Escanea el código de barras del producto'}</p>
        <p className="text-sm text-stone-500">Si el código existe en Open Food Facts se completan solos el nombre y la foto.</p>
      </div>
      <input
        ref={inputRef}
        value={code}
        disabled={step.kind === 'loading'}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && code.trim()) void lookup(code);
        }}
        inputMode="numeric"
        autoComplete="off"
        placeholder="…o escribe el código y pulsa Enter"
        className="mt-4 h-14 w-full rounded-2xl border-2 border-brand-600 px-4 text-center text-2xl font-bold tracking-widest outline-none focus:ring-4 focus:ring-brand-200"
      />
      {done.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-sm font-bold text-stone-500">Registrados ahora ({done.length})</p>
          <ul className="space-y-2">
            {done.map((p) => (
              <li key={p.id} className="flex items-center gap-3 rounded-xl bg-stone-50 p-2">
                <ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-10 w-10 rounded-lg" />
                <span className="flex-1 truncate font-semibold">{p.name}</span>
                <span className="tabular font-bold text-brand-700">{formatSoles(p.priceCents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
