import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatSoles, lineSubtotalCents, searchProducts, type ApiProduct, type ApiSale, type ApiWhatsAppMessage, type CaptureMethod, type CartLineInput } from '@bodega/shared';
import { CheckCheck, MessageCircle, Plus, Send, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, Empty, Field, inputClass, PageHeader, ProductImage, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { MAX_TABS, useCart } from '../lib/cart';
import { cn, errorMessage, isoToLimaLocal, limaLocalToIso, phoneLabel, qtyLabel, relativeTime, timeLabel } from '../lib/format';
import { useCatalog } from '../lib/hooks';
import { useToast } from '../lib/toast';

interface DraftItem {
  key: number;
  productId: number;
  quantityMilli: number | null;
  amountCents?: number;
  captureMethod: CaptureMethod;
  note: string | null;
  alternatives: Array<{ productId: number; name: string }>;
}

let keySeed = 0;

export function PedidosPage() {
  const [tab, setTab] = useState<'mensajes' | 'pedidos'>('mensajes');
  const messages = useQuery({ queryKey: ['wa-messages'], queryFn: api.waMessages, refetchInterval: 10_000 });
  const orders = useQuery({ queryKey: ['orders'], queryFn: api.orders, refetchInterval: 20_000 });
  const newCount = messages.data?.filter((m) => m.status === 'NEW').length ?? 0;

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="Pedidos por WhatsApp"
        subtitle="Los clientes escriben, tú revisas lo que entendió el sistema y armas la bolsa."
        actions={
          <div className="flex rounded-xl bg-stone-200 p-1">
            <button onClick={() => setTab('mensajes')} className={cn('rounded-lg px-4 py-2 font-bold', tab === 'mensajes' ? 'bg-white shadow' : 'text-stone-600')}>
              💬 Mensajes {newCount > 0 && <span className="ml-1 rounded-full bg-red-500 px-2 text-sm text-white">{newCount}</span>}
            </button>
            <button onClick={() => setTab('pedidos')} className={cn('rounded-lg px-4 py-2 font-bold', tab === 'pedidos' ? 'bg-white shadow' : 'text-stone-600')}>
              🧺 Pedidos {orders.data?.length ? <span className="ml-1 rounded-full bg-stone-700 px-2 text-sm text-white">{orders.data.length}</span> : null}
            </button>
          </div>
        }
      />
      <div className="min-h-0 flex-1">
        {tab === 'mensajes' ? <Inbox messages={messages.data} loading={messages.isPending} onConverted={() => setTab('pedidos')} /> : <Board orders={orders.data} loading={orders.isPending} />}
      </div>
    </div>
  );
}

// ───────────────────────────── Bandeja de mensajes ─────────────────────────────

function Inbox({ messages, loading, onConverted }: { messages: ApiWhatsAppMessage[] | undefined; loading: boolean; onConverted: () => void }) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const status = useQuery({ queryKey: ['wa-status'], queryFn: api.waStatus, staleTime: 60_000 });
  const qc = useQueryClient();
  const toast = useToast();

  const selected = messages?.find((m) => m.id === selectedId) ?? messages?.find((m) => m.status === 'NEW') ?? null;

  const ignore = useMutation({
    mutationFn: (id: number) => api.waIgnore(id),
    onSuccess: () => { setSelectedId(null); void qc.invalidateQueries({ queryKey: ['wa-messages'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  return (
    <div className="grid h-full gap-4 lg:grid-cols-[380px_1fr]">
      <div className="flex min-h-0 flex-col gap-3">
        {status.data?.simulatorEnabled && <Simulator onSent={(m) => setSelectedId(m.id)} />}
        {status.data && !status.data.webhookConfigured && (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">El enlace oficial con WhatsApp (Meta) aún no está configurado: por ahora los mensajes se simulan. Mira el README para conectarlo.</p>
        )}
        <div className="scroll-thin min-h-0 flex-1 space-y-2 overflow-y-auto rounded-2xl bg-[#e7ded3] p-3">
          {loading ? (
            <Spinner />
          ) : !messages?.length ? (
            <Empty icon="💬" title="Sin mensajes" hint="Cuando un cliente escriba, aparecerá aquí." />
          ) : (
            messages.map((m) => (
              <button key={m.id} onClick={() => setSelectedId(m.id)} className={cn('block w-full rounded-2xl p-3 text-left shadow-sm transition', m.status === 'CONVERTED' ? 'bg-white/60' : 'bg-white', selected?.id === m.id && 'ring-4 ring-brand-500')}>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-bold text-brand-800">{m.customer?.name ?? m.fromName ?? phoneLabel(m.fromPhone)}</span>
                  <span className="text-stone-400">{timeLabel(m.receivedAt)}</span>
                </div>
                <p className="mt-1 line-clamp-3 whitespace-pre-line text-stone-800">{m.text}</p>
                <div className="mt-1 flex items-center justify-between text-xs">
                  <span className="text-stone-400">{phoneLabel(m.fromPhone)}{m.simulated ? ' · simulado' : ''}</span>
                  {m.status === 'CONVERTED' ? <span className="flex items-center gap-1 font-bold text-brand-700"><CheckCheck size={14} /> Pedido creado</span> : <span className="rounded-full bg-red-500 px-2 py-0.5 font-bold text-white">Nuevo</span>}
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="min-h-0 overflow-y-auto scroll-thin">
        {selected && selected.status === 'NEW' ? (
          <Interpreter key={selected.id} message={selected} onIgnore={() => ignore.mutate(selected.id)} onConverted={onConverted} />
        ) : selected ? (
          <Card><Empty icon="✅" title="Este mensaje ya es un pedido" hint="Míralo en la pestaña Pedidos." /></Card>
        ) : (
          <Card><Empty icon="👈" title="Elige un mensaje" hint="Aquí verás lo que entendió el sistema." /></Card>
        )}
      </div>
    </div>
  );
}

const SAMPLES = [
  'Hola buenas, quiero 1 kg de papa, 2 leches gloria, medio de tomate y S/2 de limón',
  'Me manda 10 panes y 1 kilo de arroz por favor',
  'Buenos días, 3 huevos, 1/2 kg cebolla roja y un aceite',
];

function Simulator({ onSent }: { onSent: (m: ApiWhatsAppMessage) => void }) {
  const [phone, setPhone] = useState('987654321');
  const [text, setText] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  const send = useMutation({
    mutationFn: () => api.waSimulate({ fromPhone: phone, text }),
    onSuccess: (m) => { setText(''); onSent(m); void qc.invalidateQueries({ queryKey: ['wa-messages'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Card className="space-y-2 border-dashed">
      <div className="flex items-center gap-2 font-bold text-stone-700"><MessageCircle size={18} className="text-brand-600" /> Simular mensaje de un cliente</div>
      <input className={inputClass} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Celular del cliente" />
      <textarea className={cn(inputClass, 'h-20 py-2')} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escribe como escribiría un cliente…" />
      <div className="flex flex-wrap gap-1">
        {SAMPLES.map((s, i) => (
          <button key={i} onClick={() => setText(s)} className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold hover:bg-stone-200">Ejemplo {i + 1}</button>
        ))}
      </div>
      <Button variant="primary" className="w-full" disabled={!text.trim() || send.isPending} onClick={() => send.mutate()}>
        <Send size={16} /> Enviar mensaje simulado
      </Button>
    </Card>
  );
}

// ───────────────────────────── Interpretación del pedido ─────────────────────────────

function Interpreter({ message, onIgnore, onConverted }: { message: ApiWhatsAppMessage; onIgnore: () => void; onConverted: () => void }) {
  const { byId, products } = useCatalog();
  const qc = useQueryClient();
  const toast = useToast();
  const [items, setItems] = useState<DraftItem[]>(() =>
    message.parsed.items.map((i) => ({
      key: keySeed++,
      productId: i.productId,
      quantityMilli: i.quantityMilli,
      amountCents: i.captureMethod === 'BY_AMOUNT' && i.subtotalCents ? i.subtotalCents : undefined,
      captureMethod: i.captureMethod,
      note: i.note,
      alternatives: i.alternatives,
    })),
  );
  const [pickup, setPickup] = useState('');
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    // Hora de recojo sugerida: dentro de una hora, redondeada a la media hora.
    const d = new Date(Date.now() + 3600_000);
    d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
    setPickup(isoToLimaLocal(d.toISOString()));
  }, []);

  const lines = items.map((it) => {
    const p = byId.get(it.productId);
    let subtotal: number | null = null;
    if (p && it.amountCents !== undefined) subtotal = it.amountCents;
    else if (p && it.quantityMilli) subtotal = lineSubtotalCents(it.quantityMilli, p.priceCents);
    return { it, p, subtotal };
  });
  const total = lines.reduce((s, l) => s + (l.subtotal ?? 0), 0);
  const incomplete = lines.some((l) => l.subtotal === null || l.subtotal <= 0);
  const results = useMemo(() => (search.trim() ? searchProducts(products, search, 6) : []), [products, search]);

  const patch = (key: number, change: Partial<DraftItem>) => setItems((arr) => arr.map((x) => (x.key === key ? { ...x, ...change } : x)));

  const convert = useMutation({
    mutationFn: () => {
      const payload: CartLineInput[] = items.map((it) => ({
        productId: it.productId,
        quantityMilli: it.quantityMilli ?? 0,
        ...(it.amountCents !== undefined && { amountCents: it.amountCents }),
        captureMethod: it.captureMethod,
      }));
      return api.waConvert(message.id, { items: payload, pickupAt: limaLocalToIso(pickup), notes: notes || null, customerId: message.customer?.id ?? null });
    },
    onSuccess: () => {
      toast('Pedido creado. Ya puedes armarlo.', 'ok');
      for (const k of ['wa-messages', 'orders']) void qc.invalidateQueries({ queryKey: [k] });
      onConverted();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  return (
    <Card className="space-y-4">
      <div>
        <div className="mb-1 text-sm font-semibold text-stone-500">El cliente escribió</div>
        <div className="max-w-xl rounded-2xl rounded-tl-sm bg-[#d9fdd3] p-3 text-lg shadow-sm">{message.text}</div>
        <div className="mt-1 text-sm text-stone-500">De {message.customer?.name ?? message.fromName ?? 'cliente nuevo'} · {phoneLabel(message.fromPhone)} · {relativeTime(message.receivedAt)}</div>
      </div>

      <div>
        <h3 className="mb-2 text-lg font-extrabold">Esto entendí:</h3>
        {lines.length === 0 && <p className="rounded-xl bg-stone-100 p-3 text-stone-600">No reconocí ningún producto. Agrégalos abajo con el buscador.</p>}
        <ul className="space-y-2">
          {lines.map(({ it, p, subtotal }) =>
            p ? (
              <li key={it.key} className={cn('flex items-center gap-3 rounded-2xl border-2 p-2.5', subtotal === null ? 'border-amber-400 bg-amber-50' : 'border-stone-200')}>
                <ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-16 w-16 shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1">
                  <div className="font-bold">{p.name}</div>
                  {it.alternatives.length > 0 && (
                    <select className="mt-0.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-sm" value="" onChange={(e) => e.target.value && patch(it.key, { productId: Number(e.target.value), alternatives: [] })}>
                      <option value="">¿Era otro? Cambiar…</option>
                      {it.alternatives.map((a) => <option key={a.productId} value={a.productId}>{a.name}</option>)}
                    </select>
                  )}
                  {it.note && <div className="text-sm font-semibold text-amber-700">{it.note}</div>}
                </div>
                <QtyEditor item={it} product={p} onChange={(c) => patch(it.key, c)} />
                <div className="tabular w-24 text-right text-lg font-extrabold">{subtotal === null ? '—' : formatSoles(subtotal)}</div>
                <button onClick={() => setItems((a) => a.filter((x) => x.key !== it.key))} className="grid h-9 w-9 place-items-center rounded-lg text-stone-400 hover:bg-red-50 hover:text-red-600" aria-label="Quitar"><X size={18} /></button>
              </li>
            ) : null,
          )}
        </ul>
        {message.parsed.unmatched.length > 0 && (
          <p className="mt-2 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">No entendí: “{message.parsed.unmatched.join('”, “')}”. Agrégalo a mano o pregúntale al cliente.</p>
        )}
      </div>

      <div>
        <div className="relative max-w-md">
          <input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="➕ Agregar otro producto…" />
          {results.length > 0 && (
            <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl">
              {results.map((p) => (
                <li key={p.id}>
                  <button className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-brand-50" onClick={() => { setItems((a) => [...a, { key: keySeed++, productId: p.id, quantityMilli: p.saleType === 'WEIGHT' ? null : 1000, captureMethod: p.saleType === 'WEIGHT' ? 'MANUAL_WEIGHT' : 'BUTTON', note: null, alternatives: [] }]); setSearch(''); }}>
                    <ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-9 w-9 rounded-lg" />
                    <span className="flex-1 font-semibold">{p.name}</span>
                    <Plus size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="¿Cuándo pasa a recoger?">
          <input type="datetime-local" className={inputClass} value={pickup} onChange={(e) => setPickup(e.target.value)} />
        </Field>
        <Field label="Nota para armar el pedido">
          <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ej. tomates bien maduros" />
        </Field>
      </div>

      <div className="flex items-center justify-between border-t border-stone-200 pt-3">
        <div>
          <span className="text-stone-500">Total estimado </span>
          <span className="tabular text-3xl font-extrabold">{formatSoles(total)}</span>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onIgnore}><Trash2 size={16} /> Ignorar mensaje</Button>
          <Button variant="primary" size="lg" disabled={items.length === 0 || incomplete || convert.isPending} onClick={() => convert.mutate()}>
            <CheckCheck size={20} /> Crear pedido
          </Button>
        </div>
      </div>
      {incomplete && items.length > 0 && <p className="text-right text-sm font-semibold text-amber-700">Falta indicar el peso de algún producto.</p>}
    </Card>
  );
}

function QtyEditor({ item, product, onChange }: { item: DraftItem; product: ApiProduct; onChange: (c: Partial<DraftItem>) => void }) {
  if (item.amountCents !== undefined) {
    return <span className="rounded-lg bg-amber-100 px-2 py-1 text-sm font-bold text-amber-900">por monto</span>;
  }
  if (product.saleType === 'WEIGHT') {
    return (
      <div className="flex items-center gap-1">
        <input
          className="h-10 w-24 rounded-lg border-2 border-stone-300 px-2 text-right text-lg font-bold outline-none focus:border-brand-600"
          inputMode="decimal"
          placeholder="kg"
          defaultValue={item.quantityMilli ? (item.quantityMilli / 1000).toString() : ''}
          onChange={(e) => {
            const v = Number(e.target.value.replace(',', '.'));
            onChange({ quantityMilli: Number.isFinite(v) && v > 0 ? Math.round(v * 1000) : null, captureMethod: 'MANUAL_WEIGHT' });
          }}
        />
        <span className="text-sm font-semibold text-stone-500">kg</span>
      </div>
    );
  }
  const units = (item.quantityMilli ?? 1000) / 1000;
  return (
    <div className="flex items-center gap-1">
      <button className="grid h-9 w-9 place-items-center rounded-lg bg-stone-100 text-xl font-bold hover:bg-stone-200" onClick={() => onChange({ quantityMilli: Math.max(1, units - 1) * 1000 })}>−</button>
      <span className="tabular w-8 text-center text-lg font-bold">{units}</span>
      <button className="grid h-9 w-9 place-items-center rounded-lg bg-stone-100 text-xl font-bold hover:bg-stone-200" onClick={() => onChange({ quantityMilli: (units + 1) * 1000 })}>+</button>
    </div>
  );
}

// ───────────────────────────── Tablero de pedidos ─────────────────────────────

function Board({ orders, loading }: { orders: ApiSale[] | undefined; loading: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const cart = useCart();

  const prepared = useMutation({
    mutationFn: ({ id, value }: { id: number; value: boolean }) => api.setPrepared(id, value),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['orders'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const discard = useMutation({
    mutationFn: (id: number) => api.discardOrder(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['orders'] }); toast('Pedido descartado', 'info'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (loading) return <Spinner />;
  const todo = (orders ?? []).filter((o) => !o.preparedAt);
  const ready = (orders ?? []).filter((o) => o.preparedAt);

  // El pedido se abre en su propia pestaña de Vender: no pisa la venta que se esté atendiendo.
  const charge = (o: ApiSale) => {
    if (!cart.load(o)) {
      toast(`Ya hay ${MAX_TABS} clientes atendiéndose en Vender: cobra o descarta una venta primero`, 'error');
      return;
    }
    navigate('/pos');
  };

  return (
    <div className="grid h-full gap-4 lg:grid-cols-2">
      {[
        { title: '🧺 Por armar', list: todo, empty: 'No hay pedidos por armar' },
        { title: '✅ Listos para recoger', list: ready, empty: 'Aún no hay pedidos listos' },
      ].map((col, idx) => (
        <section key={col.title} className="flex min-h-0 flex-col rounded-2xl bg-stone-200/60 p-3">
          <h2 className="mb-2 px-1 text-lg font-extrabold">{col.title} <span className="text-stone-500">({col.list.length})</span></h2>
          <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto">
            {col.list.length === 0 && <Empty icon={idx === 0 ? '🎉' : '📭'} title={col.empty} />}
            {col.list.map((o) => (
              <Card key={o.id}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-extrabold">{o.label ?? `Pedido #${o.id}`}</div>
                    <div className="text-sm text-stone-500">
                      {o.pickupAt ? <>Recoge <b className="text-stone-800">{new Date(o.pickupAt).toLocaleString('es-PE', { timeZone: 'America/Lima', weekday: 'short', hour: '2-digit', minute: '2-digit' })}</b></> : 'Sin hora de recojo'}
                      {o.customer?.phone ? ` · ${phoneLabel(o.customer.phone)}` : ''}
                    </div>
                  </div>
                  <div className="tabular text-2xl font-extrabold">{formatSoles(o.totalCents)}</div>
                </div>
                {o.notes && <p className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-sm font-semibold text-amber-800">📝 {o.notes}</p>}
                <ul className="mt-2 grid gap-1">
                  {o.items.map((i) => (
                    <li key={i.id} className="flex items-center gap-2 text-sm">
                      <ProductImage imageUrl={i.imageUrl} icon={i.icon} name={i.name} className="h-8 w-8 rounded-md" />
                      <span className="flex-1 font-semibold">{i.name}</span>
                      <span className="tabular text-stone-600">{qtyLabel(i.quantityMilli, i.saleType)}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex gap-2">
                  {idx === 0 ? (
                    <Button variant="primary" className="flex-1" onClick={() => prepared.mutate({ id: o.id, value: true })}>Ya está armado</Button>
                  ) : (
                    <>
                      <Button variant="primary" className="flex-1" onClick={() => charge(o)}>Cobrar</Button>
                      <Button onClick={() => prepared.mutate({ id: o.id, value: false })}>Volver a armar</Button>
                    </>
                  )}
                  <button onClick={() => discard.mutate(o.id)} className="grid h-11 w-11 place-items-center rounded-xl text-stone-400 hover:bg-red-50 hover:text-red-600" aria-label="Descartar"><Trash2 size={18} /></button>
                </div>
              </Card>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
