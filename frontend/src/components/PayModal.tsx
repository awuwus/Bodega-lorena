import { useQuery } from '@tanstack/react-query';
import { rankTenders, TENDER_CONFIDENT_SAMPLES, tenderSamplesFor, type ApiSettings, type CheckoutInput, type PaymentInput } from '@bodega/shared';
import { Banknote, BookUser, Layers, Smartphone } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { applyRoundingFor } from '../lib/pay';
import { cn, formatSoles, plain } from '../lib/format';
import { Button, inputClass, Modal } from './ui';
import { publishDisplay } from '../lib/customerDisplay';

type Tab = 'CASH' | 'YAPE' | 'FIADO' | 'MIXED';

/** Cada método con su color: lleno cuando está elegido y suave cuando no, para reconocerlo de un vistazo. */
const TABS: Array<{ id: Tab; label: string; icon: typeof Banknote; on: string; off: string }> = [
  { id: 'CASH', label: 'Efectivo', icon: Banknote, on: 'bg-cash text-white shadow-lg shadow-green-600/40', off: 'border-green-400 bg-green-100 text-cash-dark hover:bg-green-200' },
  { id: 'YAPE', label: 'Yape', icon: Smartphone, on: 'bg-yape text-white shadow-lg shadow-purple-700/40', off: 'border-purple-400 bg-purple-100 text-yape hover:bg-purple-200' },
  { id: 'FIADO', label: 'Fiado', icon: BookUser, on: 'bg-amber-500 text-white shadow-lg shadow-amber-500/40', off: 'border-amber-400 bg-amber-100 text-amber-800 hover:bg-amber-200' },
  { id: 'MIXED', label: 'Mixto', icon: Layers, on: 'bg-gradient-to-br from-cash to-yape text-white shadow-lg shadow-purple-700/40', off: 'border-purple-300 bg-gradient-to-br from-green-100 to-purple-100 text-stone-800 hover:from-green-200 hover:to-purple-200' },
];

/** Monto para los botones, sin "S/": 50 o 23.50. */
const amountLabel = (cents: number) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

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
  const [mixCash, setMixCash] = useState('');
  const [mixYape, setMixYape] = useState('');
  const [search, setSearch] = useState('');

  const total = useMemo(() => applyRoundingFor(subtotalCents, settings, round), [subtotalCents, settings, round]);
  const totalCents = total.totalCents;
  const customers = useQuery({ queryKey: ['customers'], queryFn: api.customers, staleTime: 15_000 });
  // Con cuánto suelen pagar en esta bodega: ordena las sugerencias. Si falla, se usan costumbres típicas.
  const tenderStats = useQuery({ queryKey: ['tender-stats'], queryFn: api.tenderStats, staleTime: 600_000, retry: false });

  const tenderedCents = Math.round(Number(tendered.replace(',', '.')) * 100) || 0;
  const change = tenderedCents - totalCents;
  const toCents = (v: string) => Math.round(Number(v.replace(',', '.')) * 100) || 0;
  const mixCashCents = toCents(mixCash);
  const mixYapeCents = toCents(mixYape);
  const mixSum = mixCashCents + mixYapeCents;
  // Al escribir una parte, la otra se completa sola con lo que falta.
  const onMix = (which: 'cash' | 'yape', raw: string) => {
    const v = raw.replace(/[^\d.,]/g, '');
    const c = toCents(v);
    const other = c > 0 && c < totalCents ? plain(totalCents - c) : '';
    if (which === 'cash') { setMixCash(v); setMixYape(other); } else { setMixYape(v); setMixCash(other); }
  };

  const needsCustomer = tab === 'FIADO';
  const customer = customers.data?.find((c) => c.id === customerId) ?? null;
  const fiadoCents = tab === 'FIADO' ? totalCents : 0;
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
  } else if (tab === 'YAPE') {
    valid = true;
    payments = [{ method: 'YAPE', amountCents: totalCents }];
  } else if (tab === 'FIADO') {
    valid = customerId !== null && !overLimit;
    payments = [{ method: 'FIADO', amountCents: totalCents }];
  } else {
    valid = mixCashCents > 0 && mixYapeCents > 0 && mixSum === totalCents;
    payments = [
      { method: 'CASH', amountCents: mixCashCents, tenderedCents: mixCashCents },
      { method: 'YAPE', amountCents: mixYapeCents },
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

  // Todos los montos posibles, de menor a mayor para encontrarlos rápido; el más común lleva su marca.
  const ranked = rankTenders(totalCents, tenderStats.data, Infinity);
  const tenderOptions = ranked.map((t) => t.cents).sort((a, b) => a - b);
  const mostCommon = tenderSamplesFor(totalCents, tenderStats.data) >= TENDER_CONFIDENT_SAMPLES ? ranked[0]?.cents : undefined;

  return (
    <Modal
      wide="xl"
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

      <div className="mb-4 grid grid-cols-4 gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn('flex items-center justify-center gap-2 rounded-2xl border-2 py-3.5 text-xl font-extrabold transition', tab === t.id ? `${t.on} scale-[1.03] border-transparent` : t.off)}
          >
            <t.icon size={26} />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'CASH' && (
        <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
          <div className="space-y-3">
            <div>
              <p className="mb-1.5 font-bold text-stone-700">¿Con cuánto te paga?</p>
              <div className="relative">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-bold text-stone-400">S/</span>
                <input
                  className={cn(inputClass, 'h-16 border-2 border-green-400 pl-14 text-3xl font-extrabold focus:border-cash')}
                  value={tendered}
                  onChange={(e) => setTendered(e.target.value.replace(/[^\d.,]/g, ''))}
                  inputMode="decimal"
                  placeholder={plain(totalCents)}
                  autoFocus
                />
                {tendered && (
                  <button onClick={() => setTendered('')} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-sm font-semibold text-stone-400 hover:bg-stone-100 hover:text-stone-700">Borrar</button>
                )}
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-sm font-semibold text-stone-500">Toca con cuánto te paga</p>
              <div className="grid grid-cols-5 gap-2">
                <button onClick={() => setTendered(plain(totalCents))} className={cn('rounded-2xl border-2 py-8 text-3xl font-extrabold', tenderedCents === totalCents ? 'border-cash bg-cash text-white' : 'border-green-400 bg-green-100 text-cash-dark hover:bg-green-200')}>
                  Exacto
                </button>
                {tenderOptions.map((v) => (
                  <button key={v} onClick={() => setTendered(plain(v))} className={cn('tabular relative rounded-2xl border-2 py-8 text-3xl font-extrabold', tenderedCents === v ? 'border-cash bg-cash text-white' : v === mostCommon ? 'border-green-400 bg-green-50 hover:bg-green-100' : 'border-stone-200 bg-white hover:border-green-400 hover:bg-green-50')}>
                    <span className="mr-1 text-lg font-bold opacity-60">S/</span>
                    {amountLabel(v)}
                    {v === mostCommon && <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-cash px-2 text-xs font-bold text-white">más común</span>}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className={cn('flex flex-col justify-center rounded-2xl p-4 text-center', tenderedCents === 0 ? 'bg-stone-100 text-stone-500' : change >= 0 ? 'bg-cash text-white' : 'bg-red-100 text-red-700')}>
            {tenderedCents === 0 ? (
              <>
                <div className="text-lg font-semibold">Escribe o toca con cuánto paga</div>
                <div className="mt-1 text-sm">Si paga exacto, confirma directo.</div>
              </>
            ) : change >= 0 ? (
              <>
                <div className="mt-1 text-lg font-bold">{change === 0 ? 'Pagó exacto' : 'Dale de vuelto'}</div>
                <div className="tabular text-6xl font-extrabold">{formatSoles(change)}</div>
              </>
            ) : (
              <>
                <div className="font-semibold">Falta</div>
                <div className="tabular text-5xl font-extrabold">{formatSoles(-change)}</div>
                <div className="mt-1 text-sm">Pídele {formatSoles(-change)} más o cobra el resto por Yape (Mixto).</div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'YAPE' && (
        <div className="rounded-2xl bg-yape p-6 text-center text-white shadow-lg shadow-purple-700/30">
          <Smartphone size={36} className="mx-auto opacity-90" />
          <div className="mt-2 text-lg font-semibold opacity-90">Cobra por Yape</div>
          <div className="tabular text-6xl font-extrabold">{formatSoles(totalCents)}</div>
          <p className="mt-3 text-purple-100">Confirma cuando veas el pago en tu celular.</p>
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
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block rounded-2xl border-2 border-green-400 bg-green-50 p-3">
              <span className="mb-1.5 flex items-center gap-2 text-lg font-extrabold text-cash-dark"><Banknote size={22} /> Efectivo</span>
              <span className="relative block">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xl font-bold text-stone-400">S/</span>
                <input className={cn(inputClass, 'h-14 border-2 border-green-400 bg-white pl-11 text-2xl font-extrabold focus:border-cash')} value={mixCash} onChange={(e) => onMix('cash', e.target.value)} inputMode="decimal" placeholder="0.00" autoFocus />
              </span>
            </label>
            <label className="block rounded-2xl border-2 border-purple-400 bg-purple-50 p-3">
              <span className="mb-1.5 flex items-center gap-2 text-lg font-extrabold text-yape"><Smartphone size={22} /> Yape</span>
              <span className="relative block">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xl font-bold text-stone-400">S/</span>
                <input className={cn(inputClass, 'h-14 border-2 border-purple-400 bg-white pl-11 text-2xl font-extrabold focus:border-yape')} value={mixYape} onChange={(e) => onMix('yape', e.target.value)} inputMode="decimal" placeholder="0.00" />
              </span>
            </label>
          </div>
          {mixSum === 0 ? (
            <p className="text-center text-stone-500">Escribe cuánto paga en efectivo o por Yape; la otra parte se completa sola.</p>
          ) : (
            <p className={cn('tabular rounded-xl p-3 text-center font-bold', valid ? 'bg-stone-100 text-stone-800' : 'bg-red-50 text-red-700')}>
              <span className="text-cash-dark">{formatSoles(mixCashCents)} en efectivo</span> + <span className="text-yape">{formatSoles(mixYapeCents)} por Yape</span> = {formatSoles(mixSum)}{' '}
              {mixSum === totalCents ? (mixCashCents > 0 && mixYapeCents > 0 ? '✔' : '· usa una sola forma de pago') : mixSum < totalCents ? `· faltan ${formatSoles(totalCents - mixSum)}` : `· sobran ${formatSoles(mixSum - totalCents)}`}
            </p>
          )}
        </div>
      )}

      {error && <p className="mt-4 rounded-xl bg-red-50 p-3 font-semibold text-red-700">{error}</p>}
    </Modal>
  );
}
