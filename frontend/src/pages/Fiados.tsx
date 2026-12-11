import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiCustomer, ApiCustomerDetail } from '@bodega/shared';
import { Banknote, MessageCircle, Pencil, Plus, Search, Smartphone, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button, Empty, Field, inputClass, Modal, PageHeader, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { cn, dateLabel, errorMessage, formatSoles, phoneLabel, relativeTime } from '../lib/format';
import { useAuth } from '../lib/hooks';
import { useToast } from '../lib/toast';

const toCents = (v: string) => Math.round(Number(v.replace(',', '.')) * 100) || 0;
const money = (v: string) => v.replace(/[^\d.,]/g, '');
const NOTEBOOK_NOTE = 'Deuda del cuaderno';

/** Refresca la lista y la ficha (y la caja, si entró dinero). */
function useRefresh() {
  const qc = useQueryClient();
  return (id?: number, cash = false) => {
    void qc.invalidateQueries({ queryKey: ['customers'] });
    if (id !== undefined) void qc.invalidateQueries({ queryKey: ['customer', id] });
    if (cash) void qc.invalidateQueries({ queryKey: ['cash'] });
  };
}

function Avatar({ name, className }: { name: string; className?: string }) {
  return <div className={cn('grid shrink-0 place-items-center rounded-full bg-brand-100 font-extrabold text-brand-800', className)}>{name.trim().charAt(0).toUpperCase()}</div>;
}

export function FiadosPage() {
  const { user } = useAuth();
  const owner = user.role === 'OWNER';
  const customers = useQuery({ queryKey: ['customers'], queryFn: api.customers });
  const [selected, setSelected] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const all = customers.data ?? [];
  const totalDebt = all.reduce((s, c) => s + c.debtCents, 0);
  const owing = all.filter((c) => c.debtCents > 0).length;
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    const digits = term.replace(/\D/g, '');
    if (!term) return all;
    return all.filter((c) => c.name.toLowerCase().includes(term) || (digits.length >= 3 && (c.phone ?? '').replace(/\D/g, '').includes(digits)));
  }, [all, q]);

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader title="Fiados" subtitle="Lo que te deben los caseros" actions={<Button variant="primary" onClick={() => setAdding(true)}><Plus size={18} /> Nuevo casero</Button>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-amber-500 p-4 text-white"><div className="text-sm font-semibold opacity-80">Total por cobrar</div><div className="tabular text-4xl font-extrabold">{formatSoles(totalDebt)}</div></div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4"><div className="text-sm font-semibold text-stone-500">Caseros con deuda</div><div className="tabular text-4xl font-extrabold">{owing}</div></div>
      </div>
      {all.length > 6 && (
        <label className="relative mb-3 block max-w-sm">
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
          <input className={cn(inputClass, 'pl-10')} placeholder="Buscar por nombre o celular" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      )}
      {customers.isPending ? <Spinner /> : !all.length ? (
        <Empty icon="📒" title="Aún no hay caseros" hint={owner ? 'Agrega a quienes compran fiado. Si ya te deben algo del cuaderno, anótalo al crearlos.' : 'Agrega a quienes compran fiado.'} />
      ) : !list.length ? (
        <Empty icon="🔎" title="Nadie con ese nombre" hint="Prueba con otra parte del nombre o el celular." />
      ) : (
        <div className="scroll-thin grid min-h-0 flex-1 content-start gap-3 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">
          {list.map((c) => {
            const pct = c.creditLimitCents > 0 ? Math.min(100, (c.debtCents / c.creditLimitCents) * 100) : 0;
            return (
              <button key={c.id} onClick={() => setSelected(c.id)} className="rounded-2xl border border-stone-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-500 hover:shadow-md">
                <div className="flex items-center gap-3">
                  <Avatar name={c.name} className="h-12 w-12 text-xl" />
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
      {selected !== null && <CustomerModal id={selected} onClose={() => setSelected(null)} owner={owner} />}
      {adding && <NewCustomerModal owner={owner} onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); setSelected(id); }} />}
    </div>
  );
}

function NewCustomerModal({ owner, onClose, onCreated }: { owner: boolean; onClose: () => void; onCreated: (id: number) => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [limit, setLimit] = useState('100');
  const [debt, setDebt] = useState('');
  const refresh = useRefresh();
  const toast = useToast();
  const debtCents = owner ? toCents(debt) : 0;
  const save = useMutation({
    mutationFn: async () => {
      const created = await api.createCustomer({ name: name.trim(), phone: phone.trim() || null, creditLimitCents: toCents(limit) });
      if (debtCents > 0) {
        try {
          await api.customerCharge(created.id, { amountCents: debtCents, notes: NOTEBOOK_NOTE });
        } catch {
          toast(`${created.name} se guardó, pero la deuda no: anótala en su ficha`, 'error');
        }
      }
      return created;
    },
    onSuccess: (c) => {
      refresh(c.id);
      toast(debtCents > 0 ? `${c.name} agregado con ${formatSoles(debtCents)} de deuda` : `${c.name} agregado`, 'ok');
      onCreated(c.id);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const valid = name.trim().length >= 2 && !save.isPending;
  return (
    <Modal title="Nuevo casero" onClose={onClose} footer={<Button variant="primary" size="lg" className="w-full" disabled={!valid} onClick={() => save.mutate()}>{debtCents > 0 ? `Guardar con deuda de ${formatSoles(debtCents)}` : 'Guardar'}</Button>}>
      <div className="space-y-3">
        <Field label="Nombre"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Doña Rosa" autoFocus /></Field>
        <Field label="Celular" hint="El mismo con el que escribe por WhatsApp (opcional)"><input className={inputClass} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="9XX XXX XXX" /></Field>
        <Field label="Límite de fiado (S/)" hint={owner ? 'Hasta cuánto se le puede fiar' : 'Solo la dueña puede darle crédito'}>
          <input className={inputClass} value={owner ? limit : '0'} disabled={!owner} onChange={(e) => setLimit(money(e.target.value))} inputMode="decimal" />
        </Field>
        {owner && (
          <div className="rounded-xl border-2 border-dashed border-amber-300 bg-amber-50 p-3">
            <Field label="¿Ya te debe algo del cuaderno? (S/)" hint="Escribe el total que tiene anotado. Déjalo vacío si no debe nada.">
              <input className={cn(inputClass, 'font-bold')} value={debt} onChange={(e) => setDebt(money(e.target.value))} inputMode="decimal" placeholder="0.00" />
            </Field>
          </div>
        )}
      </div>
    </Modal>
  );
}

function CustomerModal({ id, onClose, owner }: { id: number; onClose: () => void; owner: boolean }) {
  const detail = useQuery({ queryKey: ['customer', id], queryFn: () => api.customer(id) });
  const [editing, setEditing] = useState(false);
  const c = detail.data;

  return (
    <Modal wide title={editing ? 'Editar casero' : (c?.name ?? 'Casero')} onClose={onClose}>
      {!c ? <Spinner /> : editing ? (
        <EditCustomer customer={c} onDone={() => setEditing(false)} />
      ) : (
        <div className="grid gap-5 md:grid-cols-[340px_1fr]">
          <div className="space-y-3">
            <Profile customer={c} owner={owner} onEdit={() => setEditing(true)} />
            <Balance customer={c} />
            <Actions customer={c} owner={owner} />
            {owner && <DangerZone customer={c} onDeleted={onClose} />}
          </div>
          <History customer={c} owner={owner} />
        </div>
      )}
    </Modal>
  );
}

function Profile({ customer: c, owner, onEdit }: { customer: ApiCustomerDetail; owner: boolean; onEdit: () => void }) {
  const digits = (c.phone ?? '').replace(/\D/g, '');
  const wa = digits.length === 9 ? `51${digits}` : digits;
  return (
    <div className="flex items-start gap-3">
      <Avatar name={c.name} className="h-14 w-14 text-2xl" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-xl font-extrabold">{c.name}</div>
        {c.phone ? (
          <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
            <MessageCircle size={15} /> {phoneLabel(c.phone)}
          </a>
        ) : <div className="text-sm text-stone-400">Sin celular</div>}
        {c.notes && <p className="mt-1 text-sm text-stone-600">{c.notes}</p>}
      </div>
      {owner && <Button size="sm" onClick={onEdit} aria-label="Editar casero"><Pencil size={16} /> Editar</Button>}
    </div>
  );
}

function Balance({ customer: c }: { customer: ApiCustomer }) {
  const pct = c.creditLimitCents > 0 ? Math.min(100, (c.debtCents / c.creditLimitCents) * 100) : 0;
  return (
    <div className={cn('rounded-2xl p-4 text-center', c.debtCents > 0 ? 'bg-amber-50' : 'bg-brand-50')}>
      <div className={cn('text-sm font-semibold', c.debtCents > 0 ? 'text-amber-800' : 'text-brand-800')}>{c.debtCents > 0 ? 'Debe' : 'Está al día'}</div>
      <div className={cn('tabular text-5xl font-extrabold', c.debtCents > 0 ? 'text-amber-700' : 'text-brand-700')}>{formatSoles(c.debtCents)}</div>
      {c.creditLimitCents > 0 && (
        <>
          <div className="mx-auto mt-2 h-2 max-w-60 overflow-hidden rounded-full bg-white"><div className={cn('h-full rounded-full', pct > 85 ? 'bg-red-500' : 'bg-amber-400')} style={{ width: `${pct}%` }} /></div>
          <div className="mt-1 text-sm text-stone-500">Límite {formatSoles(c.creditLimitCents)} · le quedan {formatSoles(Math.max(0, c.creditLimitCents - c.debtCents))}</div>
        </>
      )}
    </div>
  );
}

function Actions({ customer: c, owner }: { customer: ApiCustomer; owner: boolean }) {
  const [tab, setTab] = useState<'pay' | 'charge'>(c.debtCents > 0 || !owner ? 'pay' : 'charge');
  return (
    <div className="overflow-hidden rounded-2xl border border-stone-200">
      {owner && (
        <div className="grid grid-cols-2 border-b border-stone-200 bg-stone-50 p-1">
          {([['pay', '💰 Abonar'], ['charge', '📝 Anotar deuda']] as const).map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)} className={cn('rounded-xl py-2.5 font-bold transition', tab === k ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-800')}>{label}</button>
          ))}
        </div>
      )}
      <div className="p-3">{tab === 'pay' ? <PayDebt customer={c} /> : <ChargeDebt customer={c} />}</div>
    </div>
  );
}

const PAY_METHODS = [
  { id: 'CASH' as const, label: 'Efectivo', icon: Banknote, on: 'border-transparent bg-cash text-white shadow-lg shadow-green-600/40', off: 'border-green-400 bg-green-100 text-cash-dark' },
  { id: 'YAPE' as const, label: 'Yape', icon: Smartphone, on: 'border-transparent bg-yape text-white shadow-lg shadow-purple-700/40', off: 'border-purple-400 bg-purple-100 text-yape' },
];

function PayDebt({ customer: c }: { customer: ApiCustomer }) {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'CASH' | 'YAPE'>('CASH');
  const refresh = useRefresh();
  const toast = useToast();
  const cents = toCents(amount);
  const pay = useMutation({
    mutationFn: () => api.customerPayment(c.id, { method, amountCents: cents }),
    onSuccess: () => { setAmount(''); toast(`Abono de ${formatSoles(cents)} registrado`, 'ok'); refresh(c.id, true); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (c.debtCents <= 0) return <p className="py-4 text-center text-stone-500">No debe nada. 🎉</p>;
  const tooMuch = cents > c.debtCents;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {PAY_METHODS.map((m) => (
          <button key={m.id} onClick={() => setMethod(m.id)} className={cn('flex items-center justify-center gap-2 rounded-xl border-2 py-2.5 font-bold transition', method === m.id ? m.on : m.off)}>
            <m.icon size={18} /> {m.label}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input className={cn(inputClass, 'text-lg font-bold')} placeholder="Monto S/" value={amount} onChange={(e) => setAmount(money(e.target.value))} inputMode="decimal" onKeyDown={(e) => e.key === 'Enter' && cents > 0 && !tooMuch && pay.mutate()} />
        <Button onClick={() => setAmount((c.debtCents / 100).toFixed(2))}>Todo</Button>
      </div>
      {tooMuch && <p className="text-sm font-semibold text-red-600">Es más de lo que debe ({formatSoles(c.debtCents)}).</p>}
      <Button variant="primary" size="lg" className="w-full" disabled={cents <= 0 || tooMuch || pay.isPending} onClick={() => pay.mutate()}>
        {cents > 0 && !tooMuch ? `Abonar ${formatSoles(cents)}` : 'Abonar'}
      </Button>
      {method === 'CASH' && <p className="text-xs text-stone-400">El efectivo entra a la caja abierta.</p>}
    </div>
  );
}

function ChargeDebt({ customer: c }: { customer: ApiCustomer }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState(NOTEBOOK_NOTE);
  const refresh = useRefresh();
  const toast = useToast();
  const cents = toCents(amount);
  const charge = useMutation({
    mutationFn: () => api.customerCharge(c.id, { amountCents: cents, notes: note.trim() || null }),
    onSuccess: () => { setAmount(''); setNote(NOTEBOOK_NOTE); toast(`Se anotaron ${formatSoles(cents)} a ${c.name}`, 'ok'); refresh(c.id); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <div className="space-y-2">
      <p className="text-sm text-stone-500">Para lo que ya debía (por ejemplo, en el cuaderno) sin detalle de productos. <b>No mueve la caja.</b></p>
      <input className={cn(inputClass, 'text-lg font-bold')} placeholder="Monto S/" value={amount} onChange={(e) => setAmount(money(e.target.value))} inputMode="decimal" autoFocus />
      <input className={inputClass} placeholder="Nota (opcional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      <Button size="lg" className="w-full border-amber-500 bg-amber-500 text-white hover:bg-amber-600" disabled={cents <= 0 || charge.isPending} onClick={() => charge.mutate()}>
        {cents > 0 ? `Anotar ${formatSoles(cents)} de deuda` : 'Anotar deuda'}
      </Button>
    </div>
  );
}

type Row = { id: string; at: string; kind: 'fiado' | 'charge' | 'abono'; cents: number; text: string; sub: string | null; chargeId?: number };

function History({ customer: c, owner }: { customer: ApiCustomerDetail; owner: boolean }) {
  const [confirming, setConfirming] = useState<number | null>(null);
  const refresh = useRefresh();
  const toast = useToast();
  const voidCharge = useMutation({
    mutationFn: (chargeId: number) => api.voidCustomerCharge(c.id, chargeId),
    onSuccess: () => { setConfirming(null); toast('Deuda anulada', 'ok'); refresh(c.id); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const rows: Row[] = [
    ...c.fiados.map((f) => ({ id: `f${f.saleId}`, at: f.at, kind: 'fiado' as const, cents: f.amountCents, text: f.items.join(', ') || 'Venta fiada', sub: f.ticketNumber ? `Ticket #${f.ticketNumber}` : null })),
    ...c.charges.map((ch) => ({ id: `c${ch.id}`, at: ch.at, kind: 'charge' as const, cents: ch.amountCents, text: ch.notes || 'Deuda anotada', sub: ch.userName ? `anotó ${ch.userName}` : null, chargeId: ch.id })),
    ...c.abonos.map((a) => ({ id: `a${a.id}`, at: a.at, kind: 'abono' as const, cents: a.amountCents, text: `Abono con ${a.method === 'CASH' ? 'efectivo' : a.method === 'YAPE' ? 'Yape' : 'Plin'}`, sub: a.userName ? `recibió ${a.userName}` : null })),
  ].sort((x, y) => y.at.localeCompare(x.at));
  const icon = { fiado: '🛒', charge: '📝', abono: '💰' } as const;

  return (
    <div className="min-w-0">
      <h3 className="mb-2 font-extrabold">Movimientos</h3>
      {!rows.length ? <Empty icon="🗒️" title="Todavía no hay movimientos" hint="Aquí aparecen sus compras fiadas, deudas anotadas y abonos." /> : (
        <ul className="scroll-thin max-h-[60vh] space-y-2 overflow-y-auto pr-1">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 rounded-xl bg-stone-50 p-2.5">
              <span className="text-xl" aria-hidden>{icon[r.kind]}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{r.kind === 'charge' ? `Deuda anotada · ${r.text}` : r.text}</div>
                <div className="text-xs text-stone-400">{dateLabel(r.at, true)}{r.sub && ` · ${r.sub}`}</div>
              </div>
              <div className={cn('tabular shrink-0 font-bold', r.kind === 'abono' ? 'text-brand-700' : 'text-amber-700')}>{r.kind === 'abono' ? '−' : '+'} {formatSoles(r.cents)}</div>
              {owner && r.chargeId !== undefined && (confirming === r.chargeId ? (
                <span className="flex shrink-0 items-center gap-1">
                  <Button size="sm" variant="danger" disabled={voidCharge.isPending} onClick={() => voidCharge.mutate(r.chargeId!)}>Anular</Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>No</Button>
                </span>
              ) : (
                <button onClick={() => setConfirming(r.chargeId!)} className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-stone-400 hover:bg-red-50 hover:text-red-600" title="Anular si se anotó por error">Anular</button>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EditCustomer({ customer: c, onDone }: { customer: ApiCustomer; onDone: () => void }) {
  const [name, setName] = useState(c.name);
  const [phone, setPhone] = useState(c.phone ?? '');
  const [limit, setLimit] = useState((c.creditLimitCents / 100).toFixed(2));
  const [notes, setNotes] = useState(c.notes ?? '');
  const refresh = useRefresh();
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => api.updateCustomer(c.id, { name: name.trim(), phone: phone.trim() || null, creditLimitCents: toCents(limit), notes: notes.trim() || null }),
    onSuccess: () => { toast('Cambios guardados', 'ok'); refresh(c.id); onDone(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const limitCents = toCents(limit);
  return (
    <div className="mx-auto max-w-lg space-y-3">
      <div className="flex items-center gap-3"><Avatar name={name || c.name} className="h-14 w-14 text-2xl" /><p className="text-stone-500">Cambia lo que necesites y guarda.</p></div>
      <Field label="Nombre"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <Field label="Celular" hint="El mismo con el que escribe por WhatsApp"><input className={inputClass} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="9XX XXX XXX" /></Field>
      <Field label="Límite de fiado (S/)" hint={limitCents < c.debtCents ? `Ya debe ${formatSoles(c.debtCents)}: no podrá fiar más hasta que abone` : 'Hasta cuánto se le puede fiar'}>
        <input className={inputClass} value={limit} onChange={(e) => setLimit(money(e.target.value))} inputMode="decimal" />
      </Field>
      <Field label="Nota" hint="Ej. dónde vive o cuándo suele pagar"><textarea className={cn(inputClass, 'h-20 py-2')} value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} /></Field>
      <div className="flex gap-2 pt-1">
        <Button className="flex-1" size="lg" onClick={onDone}>Cancelar</Button>
        <Button className="flex-1" size="lg" variant="primary" disabled={name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>Guardar cambios</Button>
      </div>
    </div>
  );
}

function DangerZone({ customer: c, onDeleted }: { customer: ApiCustomer; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const refresh = useRefresh();
  const toast = useToast();
  const remove = useMutation({
    mutationFn: () => api.deleteCustomer(c.id),
    onSuccess: () => { toast(`${c.name} fue eliminado`, 'ok'); refresh(); onDeleted(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const owes = c.debtCents > 0;
  return (
    <div className="rounded-2xl border border-red-100 p-3">
      {!confirming ? (
        <>
          <Button variant="ghost" className="w-full text-red-600 hover:bg-red-50" disabled={owes} onClick={() => setConfirming(true)}><Trash2 size={16} /> Eliminar casero</Button>
          {owes && <p className="mt-1 text-center text-xs text-stone-400">Debe {formatSoles(c.debtCents)}: cóbrale o anula su deuda para poder eliminarlo.</p>}
        </>
      ) : (
        <div className="space-y-2 text-center">
          <p className="font-semibold">¿Eliminar a {c.name}?</p>
          <p className="text-sm text-stone-500">Ya no aparecerá en Fiados ni al cobrar. Sus ventas pasadas se conservan en los reportes.</p>
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => setConfirming(false)}>Cancelar</Button>
            <Button className="flex-1" variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>Sí, eliminar</Button>
          </div>
        </div>
      )}
    </div>
  );
}
