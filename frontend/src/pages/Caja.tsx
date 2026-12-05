import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CashMovementDto, CashSummary } from '@bodega/shared';
import { ArrowDownCircle, ArrowUpCircle, CheckCircle2, Lock, Unlock } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, Empty, Field, inputClass, Modal, PageHeader, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { cn, dateLabel, errorMessage, formatSoles, timeLabel } from '../lib/format';
import { useAuth, useCashQuery } from '../lib/hooks';
import { useToast } from '../lib/toast';

const DENOMS: Array<{ cents: number; label: string; kind: 'bill' | 'coin' }> = [
  { cents: 20000, label: 'S/ 200', kind: 'bill' },
  { cents: 10000, label: 'S/ 100', kind: 'bill' },
  { cents: 5000, label: 'S/ 50', kind: 'bill' },
  { cents: 2000, label: 'S/ 20', kind: 'bill' },
  { cents: 1000, label: 'S/ 10', kind: 'bill' },
  { cents: 500, label: 'S/ 5', kind: 'coin' },
  { cents: 200, label: 'S/ 2', kind: 'coin' },
  { cents: 100, label: 'S/ 1', kind: 'coin' },
  { cents: 50, label: '50 cént.', kind: 'coin' },
  { cents: 20, label: '20 cént.', kind: 'coin' },
  { cents: 10, label: '10 cént.', kind: 'coin' },
];

export function CajaPage() {
  const cash = useCashQuery();
  const history = useQuery({ queryKey: ['cash-sessions'], queryFn: () => api.cashSessions(20) });
  const [justClosed, setJustClosed] = useState<CashSummary | null>(null);
  const session = cash.data?.session ?? null;

  return (
    <div className="scroll-thin h-full overflow-y-auto p-5">
      <PageHeader title="Caja" subtitle={session ? `Abierta desde las ${timeLabel(session.openedAt)} por ${session.openedBy ?? '—'}` : 'La caja está cerrada'} />
      {cash.isPending ? (
        <Spinner />
      ) : session ? (
        <OpenCash session={session} movements={cash.data?.movements ?? []} onClosed={setJustClosed} />
      ) : (
        <>
          {justClosed && <ClosedReport summary={justClosed} />}
          <OpenForm />
        </>
      )}

      <h2 className="mb-3 mt-8 text-2xl font-extrabold">Cierres anteriores</h2>
      {history.isPending ? (
        <Spinner />
      ) : !history.data?.length ? (
        <Empty icon="🗂️" title="Aún no hay cierres" />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left">
            <thead className="bg-stone-50 text-sm text-stone-500">
              <tr>
                <th className="p-3">Día</th><th className="p-3">Cajero</th><th className="p-3 text-right">Tickets</th><th className="p-3 text-right">Ventas</th><th className="p-3 text-right">Ganancia</th><th className="p-3 text-right">Esperado</th><th className="p-3 text-right">Contado</th><th className="p-3 text-right">Diferencia</th>
              </tr>
            </thead>
            <tbody>
              {history.data.map((s) => (
                <tr key={s.sessionId} className="border-t border-stone-100">
                  <td className="p-3 font-semibold">{dateLabel(s.openedAt)}</td>
                  <td className="p-3 text-stone-600">{s.closedBy ?? s.openedBy ?? '—'}</td>
                  <td className="tabular p-3 text-right">{s.tickets}</td>
                  <td className="tabular p-3 text-right font-semibold">{formatSoles(s.revenueCents)}</td>
                  <td className="tabular p-3 text-right text-brand-700">{formatSoles(s.profitCents)}</td>
                  <td className="tabular p-3 text-right">{formatSoles(s.expectedCashCents)}</td>
                  <td className="tabular p-3 text-right">{s.countedCashCents === null ? '—' : formatSoles(s.countedCashCents)}</td>
                  <td className={cn('tabular p-3 text-right font-bold', (s.differenceCents ?? 0) === 0 ? 'text-stone-400' : (s.differenceCents ?? 0) > 0 ? 'text-blue-600' : 'text-red-600')}>
                    {s.differenceCents === null ? '—' : s.differenceCents === 0 ? 'Cuadró' : formatSoles(s.differenceCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

function OpenForm() {
  const [amount, setAmount] = useState('100');
  const qc = useQueryClient();
  const toast = useToast();
  const open = useMutation({
    mutationFn: () => api.openCash(Math.round(Number(amount.replace(',', '.')) * 100)),
    onSuccess: () => { toast('Caja abierta. ¡A vender!', 'ok'); void qc.invalidateQueries({ queryKey: ['cash'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const valid = amount !== '' && Number.isFinite(Number(amount.replace(',', '.'))) && Number(amount.replace(',', '.')) >= 0;
  return (
    <Card className="mx-auto max-w-xl text-center">
      <div className="text-6xl">🔓</div>
      <h2 className="mt-2 text-2xl font-extrabold">Abrir caja</h2>
      <p className="text-stone-500">¿Con cuánto sencillo empiezas el día?</p>
      <div className="mt-4 grid grid-cols-5 gap-2">
        {[0, 50, 100, 200, 300].map((v) => (
          <button key={v} onClick={() => setAmount(String(v))} className={cn('rounded-xl border-2 py-3 text-lg font-bold', Number(amount) === v ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-200 hover:bg-stone-50')}>
            S/ {v}
          </button>
        ))}
      </div>
      <input className={cn(inputClass, 'mt-3 h-14 text-center text-2xl font-bold')} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" />
      <Button variant="primary" size="lg" className="mt-4 w-full" disabled={!valid || open.isPending} onClick={() => open.mutate()}>
        <Unlock size={20} /> Abrir caja
      </Button>
    </Card>
  );
}

function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: 'green' | 'purple' | 'blue' | 'amber' | 'dark'; hint?: string }) {
  const tones = { green: 'bg-brand-600 text-white', purple: 'bg-yape text-white', blue: 'bg-plin text-white', amber: 'bg-amber-500 text-white', dark: 'bg-stone-800 text-white' };
  return (
    <div className={cn('rounded-2xl p-4 shadow-sm', tone ? tones[tone] : 'border border-stone-200 bg-white')}>
      <div className={cn('text-sm font-semibold', tone ? 'opacity-80' : 'text-stone-500')}>{label}</div>
      <div className="tabular text-3xl font-extrabold">{value}</div>
      {hint && <div className={cn('text-xs', tone ? 'opacity-80' : 'text-stone-400')}>{hint}</div>}
    </div>
  );
}

function OpenCash({ session, movements, onClosed }: { session: CashSummary; movements: CashMovementDto[]; onClosed: (s: CashSummary) => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [moving, setMoving] = useState<'IN' | 'OUT' | null>(null);
  const [closing, setClosing] = useState(false);
  const verify = useMutation({
    mutationFn: api.verifyAll,
    onSuccess: (r) => { toast(`${r.verified} pagos marcados como verificados`, 'ok'); void qc.invalidateQueries({ queryKey: ['cash'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const owner = user.role === 'OWNER';

  return (
    <>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Stat label="💵 Efectivo que debe haber" value={formatSoles(session.expectedCashCents)} tone="green" hint={`Inicio ${formatSoles(session.openingCents)} + ventas ${formatSoles(session.cashSalesCents)}${session.abonosCashCents ? ` + abonos ${formatSoles(session.abonosCashCents)}` : ''}`} />
        <Stat label="📱 Yape" value={formatSoles(session.yapeCents)} tone="purple" />
        <Stat label="📱 Plin" value={formatSoles(session.plinCents)} tone="blue" />
        <Stat label="📒 Fiado de hoy" value={formatSoles(session.fiadoCents)} tone="amber" />
        <Stat label="Ventas del día" value={formatSoles(session.revenueCents)} hint={`${session.tickets} tickets`} />
        {owner && <Stat label="Ganancia del día" value={formatSoles(session.profitCents)} hint="Ventas − costo de lo vendido" />}
        <Stat label="Entradas / salidas" value={`${formatSoles(session.cashInCents)} / ${formatSoles(session.cashOutCents)}`} hint="Movimientos de efectivo" />
        {session.roundingCents !== 0 && <Stat label="Redondeo a favor del cliente" value={formatSoles(session.roundingCents)} />}
      </div>

      {session.unverifiedDigital > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 p-4">
          <p className="font-semibold text-amber-900">📱 Hay {session.unverifiedDigital} pagos Yape/Plin sin verificar contra el historial de tu celular.</p>
          <Button onClick={() => verify.mutate()} disabled={verify.isPending}><CheckCircle2 size={18} /> Ya los revisé</Button>
        </div>
      )}
      {session.pausedSales > 0 && <p className="mt-3 rounded-2xl bg-stone-100 p-3 font-semibold text-stone-700">⏸️ Hay {session.pausedSales} ventas en espera. Cóbralas o descártalas antes de cerrar.</p>}

      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_340px]">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xl font-extrabold">Movimientos de efectivo</h2>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setMoving('IN')}><ArrowDownCircle size={16} className="text-brand-600" /> Entrada</Button>
              <Button size="sm" onClick={() => setMoving('OUT')}><ArrowUpCircle size={16} className="text-red-600" /> Salida</Button>
            </div>
          </div>
          {movements.length === 0 ? (
            <p className="p-4 text-center text-stone-500">Sin movimientos. Registra aquí lo que sacas para pagar al proveedor, o el sencillo que agregas.</p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {movements.map((m) => (
                <li key={m.id} className="flex items-center gap-3 py-2.5">
                  {m.type === 'IN' ? <ArrowDownCircle className="text-brand-600" /> : <ArrowUpCircle className="text-red-600" />}
                  <div className="flex-1">
                    <div className="font-semibold">{m.reason}</div>
                    <div className="text-sm text-stone-400">{timeLabel(m.createdAt)}{m.userName && ` · por ${m.userName}`}</div>
                  </div>
                  <div className={cn('tabular text-lg font-bold', m.type === 'IN' ? 'text-brand-700' : 'text-red-600')}>{m.type === 'IN' ? '+' : '−'} {formatSoles(m.amountCents)}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="flex flex-col items-center justify-center gap-3 text-center">
          <div className="text-5xl">🔒</div>
          <p className="text-stone-600">Al terminar el día, cuenta el efectivo y cierra la caja para ver cuánto se ganó.</p>
          <Button size="lg" variant="dark" className="w-full" onClick={() => setClosing(true)}><Lock size={20} /> Cerrar caja</Button>
        </Card>
      </div>

      {moving && <MovementModal type={moving} onClose={() => setMoving(null)} />}
      {closing && <CloseModal session={session} onClose={() => setClosing(false)} onDone={onClosed} showProfit={owner} />}
    </>
  );
}

function MovementModal({ type, onClose }: { type: 'IN' | 'OUT'; onClose: () => void }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => api.cashMovement({ type, amountCents: Math.round(Number(amount.replace(',', '.')) * 100), reason }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cash'] }); toast('Movimiento registrado', 'ok'); onClose(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const reasons = type === 'OUT' ? ['Pago a proveedor', 'Compra de bolsas', 'Pasaje', 'Retiro de la dueña'] : ['Sencillo', 'Aporte de la dueña'];
  return (
    <Modal title={type === 'IN' ? 'Entrada de efectivo' : 'Salida de efectivo'} onClose={onClose} footer={<Button variant="primary" size="lg" className="w-full" disabled={!(Number(amount) > 0) || reason.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>Guardar</Button>}>
      <div className="space-y-3">
        <Field label="Monto (S/)"><input className={cn(inputClass, 'h-14 text-2xl font-bold')} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" autoFocus /></Field>
        <Field label="Motivo">
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          {reasons.map((r) => <button key={r} onClick={() => setReason(r)} className="rounded-full bg-stone-100 px-3 py-1.5 text-sm font-semibold hover:bg-stone-200">{r}</button>)}
        </div>
      </div>
    </Modal>
  );
}

function CloseModal({ session, onClose, onDone, showProfit }: { session: CashSummary; onClose: () => void; onDone: (s: CashSummary) => void; showProfit: boolean }) {
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [manual, setManual] = useState('');
  const [notes, setNotes] = useState('');
  const qc = useQueryClient();
  const toast = useToast();

  const fromCounts = DENOMS.reduce((sum, d) => sum + d.cents * (Number(counts[d.cents]) || 0), 0);
  const hasCounts = Object.values(counts).some((v) => Number(v) > 0);
  const manualCents = Math.round(Number(manual.replace(',', '.')) * 100) || 0;
  const counted = hasCounts ? fromCounts : manualCents;
  const diff = counted - session.expectedCashCents;
  const entered = hasCounts || manual !== '';

  const close = useMutation({
    mutationFn: () => api.closeCash({ countedCents: counted, notes: notes || null }),
    onSuccess: (summary) => {
      for (const k of ['cash', 'cash-sessions', 'paused']) void qc.invalidateQueries({ queryKey: [k] });
      toast('Caja cerrada', 'ok');
      onDone(summary);
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  return (
    <Modal wide title="Cerrar caja: cuenta el efectivo" onClose={onClose}
      footer={<div className="flex items-center gap-3"><div className="flex-1 text-stone-500">Revisa el conteo: al cerrar ya no se puede cambiar.</div><Button variant="dark" size="lg" disabled={!entered || close.isPending} onClick={() => close.mutate()}><Lock size={18} /> Cerrar caja</Button></div>}>
      <div className="grid gap-5 md:grid-cols-[1fr_320px]">
        <div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {DENOMS.map((d) => (
              <label key={d.cents} className={cn('flex items-center gap-2 rounded-xl border-2 p-2', d.kind === 'bill' ? 'border-brand-200 bg-brand-50' : 'border-stone-200 bg-stone-50')}>
                <span className="w-16 font-bold">{d.label}</span>
                <span className="text-stone-400">×</span>
                <input className="h-10 w-full min-w-0 rounded-lg border border-stone-300 bg-white px-2 text-center text-lg font-bold outline-none focus:border-brand-600" inputMode="numeric" value={counts[d.cents] ?? ''} onChange={(e) => setCounts((c) => ({ ...c, [d.cents]: e.target.value.replace(/\D/g, '') }))} placeholder="0" />
              </label>
            ))}
          </div>
          <div className="mt-3">
            <Field label="…o escribe el total contado (S/)"><input className={inputClass} value={manual} disabled={hasCounts} onChange={(e) => setManual(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" placeholder={hasCounts ? 'Usando el conteo por billetes' : '0.00'} /></Field>
          </div>
          <div className="mt-3"><Field label="Observaciones (opcional)"><input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field></div>
        </div>
        <div className="space-y-3">
          <div className="rounded-2xl bg-stone-100 p-4">
            <div className="flex justify-between"><span className="text-stone-500">Debe haber</span><b className="tabular">{formatSoles(session.expectedCashCents)}</b></div>
            <div className="flex justify-between"><span className="text-stone-500">Contaste</span><b className="tabular">{formatSoles(counted)}</b></div>
          </div>
          <div className={cn('rounded-2xl p-4 text-center', !entered ? 'bg-stone-100 text-stone-400' : diff === 0 ? 'bg-brand-100 text-brand-800' : diff > 0 ? 'bg-blue-100 text-blue-800' : 'bg-red-100 text-red-700')}>
            <div className="font-semibold">{!entered ? 'Cuenta el efectivo' : diff === 0 ? '¡Cuadró perfecto!' : diff > 0 ? 'Sobra' : 'Falta'}</div>
            {entered && diff !== 0 && <div className="tabular text-5xl font-extrabold">{formatSoles(Math.abs(diff))}</div>}
            {entered && diff === 0 && <div className="text-5xl">🎉</div>}
          </div>
          <div className="rounded-2xl border border-stone-200 p-4 text-sm">
            <div className="flex justify-between"><span>Ventas ({session.tickets})</span><b className="tabular">{formatSoles(session.revenueCents)}</b></div>
            {showProfit && <div className="flex justify-between text-brand-700"><span>Ganancia</span><b className="tabular">{formatSoles(session.profitCents)}</b></div>}
            <div className="flex justify-between"><span>Yape + Plin</span><b className="tabular">{formatSoles(session.yapeCents + session.plinCents)}</b></div>
            <div className="flex justify-between"><span>Fiado</span><b className="tabular">{formatSoles(session.fiadoCents)}</b></div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ClosedReport({ summary }: { summary: CashSummary }) {
  const { user } = useAuth();
  const diff = summary.differenceCents ?? 0;
  return (
    <Card className="mx-auto mb-6 max-w-3xl border-brand-200 bg-brand-50">
      <div className="mb-3 flex items-center gap-3">
        <div className="text-4xl">🧾</div>
        <div>
          <h2 className="text-2xl font-extrabold">Caja cerrada</h2>
          <p className="text-stone-600">{diff === 0 ? 'El efectivo cuadró exacto.' : diff > 0 ? `Sobraron ${formatSoles(diff)}.` : `Faltaron ${formatSoles(-diff)}.`}</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Ventas" value={formatSoles(summary.revenueCents)} hint={`${summary.tickets} tickets`} />
        {user.role === 'OWNER' && <Stat label="Ganancia" value={formatSoles(summary.profitCents)} tone="green" />}
        <Stat label="Efectivo contado" value={formatSoles(summary.countedCashCents ?? 0)} />
        <Stat label="Yape + Plin" value={formatSoles(summary.yapeCents + summary.plinCents)} />
      </div>
      <p className="mt-3 text-sm text-stone-500">Ya puedes abrir la caja del siguiente turno cuando quieras.</p>
    </Card>
  );
}
