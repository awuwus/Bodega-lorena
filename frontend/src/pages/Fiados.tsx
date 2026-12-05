import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiCustomer } from '@bodega/shared';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, Empty, Field, inputClass, Modal, PageHeader, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { cn, dateLabel, errorMessage, formatSoles, phoneLabel, relativeTime } from '../lib/format';
import { useAuth } from '../lib/hooks';
import { useToast } from '../lib/toast';

export function FiadosPage() {
  const { user } = useAuth();
  const customers = useQuery({ queryKey: ['customers'], queryFn: api.customers });
  const [selected, setSelected] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const totalDebt = customers.data?.reduce((s, c) => s + c.debtCents, 0) ?? 0;
  const owing = customers.data?.filter((c) => c.debtCents > 0).length ?? 0;

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader title="Fiados" subtitle="Lo que te deben los caseros" actions={<Button variant="primary" onClick={() => setAdding(true)}><Plus size={18} /> Nuevo casero</Button>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-amber-500 p-4 text-white"><div className="text-sm font-semibold opacity-80">Total por cobrar</div><div className="tabular text-4xl font-extrabold">{formatSoles(totalDebt)}</div></div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4"><div className="text-sm font-semibold text-stone-500">Caseros con deuda</div><div className="tabular text-4xl font-extrabold">{owing}</div></div>
      </div>
      {customers.isPending ? <Spinner /> : !customers.data?.length ? <Empty icon="📒" title="Aún no hay caseros" hint="Agrega a quienes compran fiado." /> : (
        <div className="scroll-thin grid min-h-0 flex-1 content-start gap-3 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">
          {customers.data.map((c) => {
            const pct = c.creditLimitCents > 0 ? Math.min(100, (c.debtCents / c.creditLimitCents) * 100) : 0;
            return (
              <button key={c.id} onClick={() => setSelected(c.id)} className="rounded-2xl border border-stone-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500 hover:shadow-md">
                <div className="flex items-center gap-3">
                  <div className="grid h-12 w-12 place-items-center rounded-full bg-brand-100 text-xl font-extrabold text-brand-800">{c.name.charAt(0)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-lg font-bold">{c.name}</div>
                    <div className="text-sm text-stone-500">{phoneLabel(c.phone) || 'Sin celular'}{c.lastPurchaseAt ? ` · ${relativeTime(c.lastPurchaseAt)}` : ''}</div>
                  </div>
                </div>
                <div className="mt-3 flex items-end justify-between">
                  <span className="text-sm text-stone-500">Debe</span>
                  <span className={cn('tabular text-2xl font-extrabold', c.debtCents > 0 ? 'text-amber-700' : 'text-stone-400')}>{formatSoles(c.debtCents)}</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-stone-100"><div className={cn('h-full rounded-full', pct > 85 ? 'bg-red-500' : 'bg-amber-400')} style={{ width: `${pct}%` }} /></div>
                <div className="mt-1 text-xs text-stone-400">Límite {formatSoles(c.creditLimitCents)}</div>
              </button>
            );
          })}
        </div>
      )}
      {selected !== null && <CustomerModal id={selected} onClose={() => setSelected(null)} owner={user.role === 'OWNER'} />}
      {adding && <NewCustomerModal onClose={() => setAdding(false)} />}
    </div>
  );
}

function NewCustomerModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [limit, setLimit] = useState('100');
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => api.createCustomer({ name, phone: phone || null, creditLimitCents: Math.round(Number(limit.replace(',', '.')) * 100) || 0 }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['customers'] }); toast('Casero agregado', 'ok'); onClose(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Modal title="Nuevo casero" onClose={onClose} footer={<Button variant="primary" size="lg" className="w-full" disabled={name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>Guardar</Button>}>
      <div className="space-y-3">
        <Field label="Nombre"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label="Celular (el mismo con el que escribe por WhatsApp)"><input className={inputClass} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></Field>
        <Field label="Límite de fiado (S/)"><input className={inputClass} value={limit} onChange={(e) => setLimit(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" /></Field>
      </div>
    </Modal>
  );
}

function CustomerModal({ id, onClose, owner }: { id: number; onClose: () => void; owner: boolean }) {
  const detail = useQuery({ queryKey: ['customer', id], queryFn: () => api.customer(id) });
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'CASH' | 'YAPE' | 'PLIN'>('CASH');
  const [limit, setLimit] = useState<string | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const c: ApiCustomer | undefined = detail.data;
  const cents = Math.round(Number(amount.replace(',', '.')) * 100) || 0;

  const pay = useMutation({
    mutationFn: () => api.customerPayment(id, { method, amountCents: cents }),
    onSuccess: () => { setAmount(''); toast('Abono registrado', 'ok'); for (const k of [['customer', id], ['customers'], ['cash']]) void qc.invalidateQueries({ queryKey: k }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const saveLimit = useMutation({
    mutationFn: () => api.updateCustomer(id, { creditLimitCents: Math.round(Number((limit ?? '0').replace(',', '.')) * 100) }),
    onSuccess: () => { setLimit(null); toast('Límite actualizado', 'ok'); for (const k of [['customer', id], ['customers']]) void qc.invalidateQueries({ queryKey: k }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  return (
    <Modal wide title={c?.name ?? 'Casero'} onClose={onClose}>
      {!detail.data ? <Spinner /> : (
        <div className="grid gap-5 md:grid-cols-[320px_1fr]">
          <div className="space-y-3">
            <div className="rounded-2xl bg-amber-50 p-4 text-center">
              <div className="text-sm font-semibold text-amber-800">Debe</div>
              <div className="tabular text-5xl font-extrabold text-amber-700">{formatSoles(detail.data.debtCents)}</div>
              <div className="text-sm text-stone-500">Límite {formatSoles(detail.data.creditLimitCents)}</div>
            </div>
            <div className="rounded-2xl border border-stone-200 p-3">
              <p className="mb-2 font-bold">Registrar abono</p>
              <div className="grid grid-cols-3 gap-1">
                {(['CASH', 'YAPE', 'PLIN'] as const).map((m) => <button key={m} onClick={() => setMethod(m)} className={cn('rounded-lg border-2 py-2 text-sm font-bold', method === m ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-200')}>{m === 'CASH' ? 'Efectivo' : m === 'YAPE' ? 'Yape' : 'Plin'}</button>)}
              </div>
              <input className={cn(inputClass, 'mt-2 text-lg font-bold')} placeholder="Monto S/" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" />
              <div className="mt-2 flex gap-2">
                <Button className="flex-1" onClick={() => setAmount((detail.data!.debtCents / 100).toFixed(2))} disabled={detail.data.debtCents <= 0}>Todo</Button>
                <Button variant="primary" className="flex-1" disabled={cents <= 0 || cents > detail.data.debtCents || pay.isPending} onClick={() => pay.mutate()}>Abonar</Button>
              </div>
              {method === 'CASH' && <p className="mt-1 text-xs text-stone-400">El efectivo entra a la caja abierta.</p>}
            </div>
            {owner && (
              <div className="rounded-2xl border border-stone-200 p-3">
                <p className="mb-2 font-bold">Límite de fiado</p>
                <div className="flex gap-2">
                  <input className={inputClass} value={limit ?? (detail.data.creditLimitCents / 100).toFixed(2)} onChange={(e) => setLimit(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" />
                  <Button disabled={limit === null || saveLimit.isPending} onClick={() => saveLimit.mutate()}>Guardar</Button>
                </div>
              </div>
            )}
          </div>
          <div className="min-w-0">
            <h3 className="mb-2 font-extrabold">Historial</h3>
            <ul className="space-y-2">
              {[
                ...detail.data.fiados.map((f) => ({ at: f.at, kind: 'fiado' as const, cents: f.amountCents, text: f.items.join(', '), by: null as string | null, id: `f${f.saleId}` })),
                ...detail.data.abonos.map((a) => ({ at: a.at, kind: 'abono' as const, cents: a.amountCents, text: `Abono en ${a.method === 'CASH' ? 'efectivo' : a.method === 'YAPE' ? 'Yape' : 'Plin'}`, by: a.userName, id: `a${a.id}` })),
              ].sort((x, y) => y.at.localeCompare(x.at)).map((row) => (
                <li key={row.id} className="flex items-center gap-3 rounded-xl bg-stone-50 p-2.5">
                  <span className="text-xl">{row.kind === 'fiado' ? '📒' : '💰'}</span>
                  <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{row.text}</div><div className="text-xs text-stone-400">{dateLabel(row.at, true)}{row.by && ` · recibió ${row.by}`}</div></div>
                  <div className={cn('tabular font-bold', row.kind === 'fiado' ? 'text-amber-700' : 'text-brand-700')}>{row.kind === 'fiado' ? '+' : '−'} {formatSoles(row.cents)}</div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  );
}
