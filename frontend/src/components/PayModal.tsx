import { useQuery } from '@tanstack/react-query';
import type { ApiSettings, CheckoutInput, PaymentInput, PaymentMethod } from '@bodega/shared';
import { Banknote, BookUser, Layers, Smartphone } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { applyRoundingFor } from '../lib/pay';
import { cn, formatSoles, plain } from '../lib/format';
import { Button, inputClass, Modal } from './ui';
import { publishDisplay } from '../lib/customerDisplay';

type Tab = 'CASH' | 'YAPE' | 'PLIN' | 'FIADO' | 'MIXED';

const TABS: Array<{ id: Tab; label: string; icon: typeof Banknote; color: string }> = [
  { id: 'CASH', label: 'Efectivo', icon: Banknote, color: 'bg-brand-600' },
  { id: 'YAPE', label: 'Yape', icon: Smartphone, color: 'bg-yape' },
  { id: 'PLIN', label: 'Plin', icon: Smartphone, color: 'bg-plin' },
  { id: 'FIADO', label: 'Fiado', icon: BookUser, color: 'bg-amber-600' },
  { id: 'MIXED', label: 'Mixto', icon: Layers, color: 'bg-stone-700' },
];

const BILLS = [10, 20, 50, 100, 200];

export function PayModal({
  subtotalCents,
  settings,
  customerId,
  onCustomer,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  subtotalCents: number;
  settings: ApiSettings;
  customerId: number | null;
  onCustomer: (id: number | null) => void;
  busy: boolean;
  error: string | null;
  onConfirm: (input: Pick<CheckoutInput, 'payments' | 'applyRounding' | 'customerId'>) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>('CASH');
  const [round, setRound] = useState(true);
  const [tendered, setTendered] = useState('');
  const [mixedCash, setMixedCash] = useState('');
  const [mixedRest, setMixedRest] = useState<'YAPE' | 'PLIN' | 'FIADO'>('YAPE');
  const [search, setSearch] = useState('');

  const total = useMemo(() => applyRoundingFor(subtotalCents, settings, round), [subtotalCents, settings, round]);
  const totalCents = total.totalCents;
  const qr = useQuery({ queryKey: ['payment-qr'], queryFn: api.paymentQr, staleTime: 120_000 });
  const customers = useQuery({ queryKey: ['customers'], queryFn: api.customers, staleTime: 15_000 });

  const tenderedCents = Math.round(Number(tendered.replace(',', '.')) * 100) || 0;
  const change = tenderedCents - totalCents;
  const mixedCashCents = Math.min(totalCents, Math.round(Number(mixedCash.replace(',', '.')) * 100) || 0);
  const mixedRestCents = totalCents - mixedCashCents;

  const needsCustomer = tab === 'FIADO' || (tab === 'MIXED' && mixedRest === 'FIADO' && mixedRestCents > 0);
  const customer = customers.data?.find((c) => c.id === customerId) ?? null;
  const fiadoCents = tab === 'FIADO' ? totalCents : tab === 'MIXED' && mixedRest === 'FIADO' ? mixedRestCents : 0;
  const overLimit = customer !== null && fiadoCents > 0 && customer.debtCents + fiadoCents > customer.creditLimitCents;

  // El visor del cliente muestra cómo va el cobro.
  useEffect(() => {
    publishDisplay({
      kind: 'pay',
      storeName: settings.storeName,
      totalCents,
      method: tab,
      ...(tab === 'CASH' && tenderedCents >= totalCents ? { tenderedCents, changeCents: change } : {}),
    });
  }, [tab, totalCents, tenderedCents, change, settings.storeName]);

  let payments: PaymentInput[] = [];
  let valid = false;
  if (tab === 'CASH') {
    const t = tenderedCents || totalCents;
    valid = t >= totalCents;
    payments = [{ method: 'CASH', amountCents: totalCents, tenderedCents: t }];
  } else if (tab === 'YAPE' || tab === 'PLIN') {
    valid = true;
    payments = [{ method: tab, amountCents: totalCents }];
  } else if (tab === 'FIADO') {
    valid = customerId !== null && !overLimit;
    payments = [{ method: 'FIADO', amountCents: totalCents }];
  } else {
    valid = mixedCashCents > 0 && mixedRestCents > 0 && (mixedRest !== 'FIADO' || (customerId !== null && !overLimit));
    payments = [
      { method: 'CASH', amountCents: mixedCashCents, tenderedCents: mixedCashCents },
      { method: mixedRest as PaymentMethod, amountCents: mixedRestCents },
    ];
  }
  if (totalCents <= 0) valid = false;

  const filteredCustomers = (customers.data ?? []).filter((c) => c.name.toLowerCase().includes(search.toLowerCase()));

  function confirm() {
    onConfirm({ payments, applyRounding: round ? undefined : false, customerId });
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && valid && !busy && (e.target as HTMLElement).tagName !== 'BUTTON') {
        e.preventDefault();
        confirm();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const digital = tab === 'YAPE' || tab === 'PLIN';
  const qrImage = tab === 'YAPE' ? qr.data?.yapeQrImage : qr.data?.plinQrImage;
  const phone = tab === 'YAPE' ? qr.data?.yapePhone : qr.data?.plinPhone;

  return (
    <Modal
      wide
      title="Cobrar"
      onClose={onClose}
      footer={
        <div className="flex items-center gap-3">
          {settings.roundingEnabled && total.adjustmentCents !== 0 && (
            <label className="flex items-center gap-2 text-sm font-semibold text-stone-600">
              <input type="checkbox" checked={round} onChange={(e) => setRound(e.target.checked)} className="h-5 w-5 accent-green-600" />
              Redondear ({formatSoles(subtotalCents)} → {formatSoles(totalCents)})
            </label>
          )}
          <Button className="ml-auto" size="lg" variant="primary" disabled={!valid || busy} onClick={confirm}>
            {busy ? 'Cobrando…' : `Confirmar cobro · ${formatSoles(totalCents)}`}
          </Button>
        </div>
      }
    >
      <div className="mb-4 text-center">
        <div className="text-stone-500">Total a cobrar</div>
        <div className="tabular text-7xl font-extrabold tracking-tight text-stone-900">{formatSoles(totalCents)}</div>
      </div>

      <div className="mb-4 grid grid-cols-5 gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn('flex flex-col items-center gap-1 rounded-2xl border-2 py-3 font-bold transition', tab === t.id ? `${t.color} border-transparent text-white shadow-lg` : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50')}
          >
            <t.icon size={26} />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'CASH' && (
        <div>
          <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
            <button onClick={() => setTendered(plain(totalCents))} className="rounded-xl border-2 border-brand-600 bg-brand-50 py-3 text-lg font-bold text-brand-700">
              Exacto
            </button>
            {BILLS.map((b) => (
              <button key={b} onClick={() => setTendered(String(b))} className={cn('rounded-xl border-2 py-3 text-lg font-bold', tenderedCents === b * 100 ? 'border-brand-600 bg-brand-50' : 'border-stone-200 hover:bg-stone-50')}>
                S/ {b}
              </button>
            ))}
          </div>
          <input className={cn(inputClass, 'h-14 text-center text-2xl font-bold')} value={tendered} onChange={(e) => setTendered(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" placeholder="¿Con cuánto paga el cliente?" autoFocus />
          <div className={cn('mt-3 rounded-2xl p-4 text-center', tenderedCents === 0 ? 'bg-stone-100 text-stone-500' : change >= 0 ? 'bg-brand-100 text-brand-800' : 'bg-red-100 text-red-700')}>
            {tenderedCents === 0 ? (
              <div className="text-lg font-semibold">Si paga exacto, confirma directo</div>
            ) : change >= 0 ? (
              <>
                <div className="font-semibold">Vuelto</div>
                <div className="tabular text-6xl font-extrabold">{formatSoles(change)}</div>
              </>
            ) : (
              <>
                <div className="font-semibold">Falta</div>
                <div className="tabular text-5xl font-extrabold">{formatSoles(-change)}</div>
              </>
            )}
          </div>
        </div>
      )}

      {digital && (
        <div className="grid items-center gap-4 rounded-2xl bg-stone-50 p-4 sm:grid-cols-[220px_1fr]">
          <div className="mx-auto grid h-52 w-52 place-items-center overflow-hidden rounded-2xl border border-stone-200 bg-white">
            {qrImage ? <img src={qrImage} alt={`QR de ${tab === 'YAPE' ? 'Yape' : 'Plin'}`} className="h-full w-full object-contain" /> : <span className="p-4 text-center text-stone-400">Sin QR cargado.<br />Se sube en Ajustes.</span>}
          </div>
          <div>
            <p className="text-lg font-semibold">El cliente paga con {tab === 'YAPE' ? 'Yape' : 'Plin'}</p>
            {phone && <p className="tabular text-3xl font-extrabold">{phone}</p>}
            <p className="mt-2 text-stone-500">Revisa en tu celular que llegó el pago antes de confirmar. Se puede marcar como verificado en Caja.</p>
          </div>
        </div>
      )}

      {needsCustomer && (
        <div className="mt-4">
          <p className="mb-2 font-semibold text-stone-700">¿A quién se le fía?</p>
          <input className={inputClass} placeholder="Buscar casero…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="scroll-thin mt-2 grid max-h-52 gap-2 overflow-y-auto sm:grid-cols-2">
            {filteredCustomers.map((c) => {
              const available = c.creditLimitCents - c.debtCents;
              return (
                <button key={c.id} onClick={() => onCustomer(c.id)} className={cn('rounded-xl border-2 p-3 text-left', customerId === c.id ? 'border-amber-500 bg-amber-50' : 'border-stone-200 hover:bg-stone-50')}>
                  <div className="font-bold">{c.name}</div>
                  <div className="text-sm text-stone-500">
                    Debe {formatSoles(c.debtCents)} · disponible <span className={available < fiadoCents ? 'font-bold text-red-600' : 'font-bold text-brand-700'}>{formatSoles(Math.max(0, available))}</span>
                  </div>
                </button>
              );
            })}
          </div>
          {overLimit && customer && <p className="mt-2 rounded-xl bg-red-50 p-3 font-semibold text-red-700">{customer.name} pasaría su límite de {formatSoles(customer.creditLimitCents)}. Cobra parte en efectivo (Mixto) o pídele un abono.</p>}
        </div>
      )}

      {tab === 'MIXED' && (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-1 font-semibold">Paga en efectivo</p>
              <input className={cn(inputClass, 'h-14 text-xl font-bold')} value={mixedCash} onChange={(e) => setMixedCash(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" placeholder="0.00" autoFocus />
            </div>
            <div>
              <p className="mb-1 font-semibold">Y el resto ({formatSoles(Math.max(0, mixedRestCents))}) con</p>
              <div className="grid grid-cols-3 gap-2">
                {(['YAPE', 'PLIN', 'FIADO'] as const).map((m) => (
                  <button key={m} onClick={() => setMixedRest(m)} className={cn('h-14 rounded-xl border-2 font-bold', mixedRest === m ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-200')}>
                    {m === 'YAPE' ? 'Yape' : m === 'PLIN' ? 'Plin' : 'Fiado'}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {mixedCashCents <= 0 && <p className="text-sm text-stone-500">Escribe cuánto paga en efectivo; lo demás va al otro método.</p>}
        </div>
      )}

      {error && <p className="mt-4 rounded-xl bg-red-50 p-3 font-semibold text-red-700">{error}</p>}
    </Modal>
  );
}
