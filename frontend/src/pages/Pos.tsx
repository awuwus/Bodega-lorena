import { useMutation, useQueryClient } from '@tanstack/react-query';
import { decodePrepackBarcode, formatSoles, parsePluBarcode, searchProducts, type ApiProduct, type ApiSale, type CaptureMethod, type CatalogResponse } from '@bodega/shared';
import { Clock, Minus, PauseCircle, Plus, Printer, Search, Star, Trash2, UserPlus, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { BarcodeRegister } from '../components/BarcodeRegister';
import { LinkBarcode } from '../components/LinkBarcode';
import { PayModal } from '../components/PayModal';
import { printTicket } from '../components/Ticket';
import { Button, Empty, ErrorBox, Modal, ProductImage, Spinner } from '../components/ui';
import { UnitAmountModal, WeighModal, type WeighResult } from '../components/WeighModal';
import { api } from '../lib/api';
import { cartTotals, isEmptyTab, MAX_TABS, tabLabel, toInputs, useActiveCart, viewLines, type CartViewLine } from '../lib/cart';
import { publishDisplay } from '../lib/customerDisplay';
import { cn, errorMessage, priceLabel, qtyLabel, relativeTime } from '../lib/format';
import { useAuth, useCashQuery, useCatalog, useHotkey } from '../lib/hooks';
import { useScale } from '../lib/scale';
import { beep } from '../lib/sound';
import { useToast } from '../lib/toast';

const MULTIPLIERS = [2, 3, 5, 10, 12];
/**
 * Lo que tiene código de barras entra con el lector; la grilla es para lo que hay que tocar.
 * Por eso primero va lo que se pesa, luego lo suelto (pan, huevos) y los packs, y al final lo que tiene código.
 */
type TapGroup = 'weigh' | 'loose' | 'coded';
const TAP_GROUPS: Array<{ key: TapGroup; title: string; hint: string }> = [
  { key: 'weigh', title: '⚖️ Para pesar', hint: 'toca y pon la bolsa en la balanza' },
  { key: 'loose', title: '🥖 Sueltos y packs', hint: 'pan, huevos, packs' },
  { key: 'coded', title: '📦 Con código de barras', hint: 'se agregan solos al escanear' },
];
function tapGroup(p: ApiProduct): TapGroup {
  if (p.saleType === 'WEIGHT') return 'weigh';
  if (p.saleType === 'PACK' || p.sellByAmount || !p.barcode) return 'loose';
  return 'coded';
}

interface Section {
  key: string;
  title?: string;
  hint?: string;
  items: ApiProduct[];
}

export function PosPage() {
  const catalog = useCatalog();
  const cash = useCashQuery();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const cart = useActiveCart(); // la venta del cliente que se atiende ahora (hay una por pestaña)
  const searchRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<number | 'all' | 'recent'>('all');
  const [multiplier, setMultiplier] = useState(1);
  const [weighing, setWeighing] = useState<ApiProduct | null>(null);
  const [byAmount, setByAmount] = useState<ApiProduct | null>(null);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [showPaused, setShowPaused] = useState(false);
  const [receipt, setReceipt] = useState<{ sale: ApiSale; lowStock: string[] } | null>(null);
  // Código escaneado que no existe: la dueña puede registrarlo al momento.
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [registering, setRegistering] = useState<string | null>(null);
  // Código real de un producto que ya existe (los abarrotes de la demo traen códigos inventados).
  const [linking, setLinking] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const { user } = useAuth();

  const { products, categories, settings, byId } = catalog;
  const lines = useMemo(() => viewLines(cart.lines, byId), [cart.lines, byId]);
  const totals = useMemo(() => cartTotals(lines, settings), [lines, settings]);
  // Resumen de cada cliente que se está atendiendo (para las pestañas).
  const tabSummaries = useMemo(
    () =>
      cart.tabs.map((tab) => {
        const v = viewLines(tab.lines, byId);
        return { tab, count: v.length, totalCents: cartTotals(v, settings).totalCents };
      }),
    [cart.tabs, byId, settings],
  );
  const open = cash.data?.session?.status === 'OPEN';

  // "10*pan": el número antes del * es la cantidad rápida.
  const parsed = useMemo(() => {
    const m = /^(\d{1,3})\s*[x*]\s*(.*)$/i.exec(query);
    return m ? { qty: Math.max(1, Number(m[1])), text: m[2] ?? '' } : { qty: multiplier, text: query };
  }, [query, multiplier]);

  // Cuántas veces se vendió cada producto en los últimos 30 días: ordena todo lo que se muestra.
  const salesCount = useMemo(() => new Map((catalog.data?.topSellers ?? []).map((t) => [t.productId, t.tickets])), [catalog.data]);
  const recentIds = catalog.data?.recent;

  const sections = useMemo((): Section[] => {
    const pool = products.filter((p) => p.isActive);
    const sold = (p: ApiProduct) => salesCount.get(p.id) ?? 0;
    const byPopularity = (a: ApiProduct, b: ApiProduct) => sold(b) - sold(a) || a.name.localeCompare(b.name, 'es');
    // Favoritos primero (en el orden en que se fijaron), luego lo que más se vende.
    const byPriority = (a: ApiProduct, b: ApiProduct) =>
      Number(b.isQuickAccess) - Number(a.isQuickAccess) ||
      (a.isQuickAccess && b.isQuickAccess ? a.quickAccessOrder - b.quickAccessOrder : 0) ||
      byPopularity(a, b);
    const text = parsed.text.trim();
    // En la búsqueda, a igual coincidencia gana el que más se vende.
    if (text) return [{ key: 'search', items: searchProducts([...pool].sort(byPopularity), text, 60) }];
    if (category === 'recent') {
      const items = (recentIds ?? []).map((id) => byId.get(id)).filter((p): p is ApiProduct => Boolean(p));
      return [{ key: 'recent', items }];
    }
    if (category !== 'all') return [{ key: 'cat', items: pool.filter((p) => p.categoryId === category).sort(byPriority) }];

    return TAP_GROUPS.map((g) => ({ key: g.key, title: g.title, hint: g.hint, items: pool.filter((p) => tapGroup(p) === g.key).sort(byPriority) })).filter(
      (sec) => sec.items.length > 0,
    );
  }, [products, parsed.text, category, salesCount, recentIds, byId]);
  const visible = useMemo(() => sections.flatMap((sec) => sec.items), [sections]);

  // ── Favoritos: la dueña fija o quita un producto con la estrella.
  const toggleFavorite = useMutation({
    mutationFn: (p: ApiProduct) => {
      const lastOrder = Math.max(0, ...products.filter((x) => x.isQuickAccess).map((x) => x.quickAccessOrder));
      return api.updateProduct(p.id, p.isQuickAccess ? { isQuickAccess: false } : { isQuickAccess: true, quickAccessOrder: lastOrder + 1 });
    },
    onMutate: (p) => {
      // Cambia la estrella al instante, sin esperar al servidor.
      qc.setQueryData<CatalogResponse>(['catalog'], (old) =>
        old ? { ...old, products: old.products.map((x) => (x.id === p.id ? { ...x, isQuickAccess: !p.isQuickAccess } : x)) } : old,
      );
    },
    onSuccess: (_saved, p) => toast(p.isQuickAccess ? `${p.name} ya no está en favoritos` : `⭐ ${p.name} ahora está en favoritos`, 'ok'),
    onError: (e) => toast(errorMessage(e), 'error'),
    onSettled: () => {
      for (const k of ['catalog', 'products-all']) void qc.invalidateQueries({ queryKey: [k] });
    },
  });
  const isOwner = user.role === 'OWNER';

  // ── Agregar productos
  const addProduct = useCallback(
    (product: ApiProduct, method: CaptureMethod, qty = 1) => {
      if (product.priceCents <= 0) {
        toast(`"${product.name}" no tiene precio. Actualízalo en Inventario.`, 'error');
        beep.error();
        return;
      }
      if (product.saleType === 'WEIGHT') {
        setWeighing(product);
        return;
      }
      cart.addUnits(product, qty, method);
      beep.add();
      setMultiplier(1);
    },
    [cart, toast],
  );

  function pickProduct(product: ApiProduct, method: CaptureMethod = 'BUTTON') {
    addProduct(product, method, parsed.qty);
    if (product.saleType !== 'WEIGHT') {
      setQuery('');
      setMultiplier(1);
    }
  }

  const handleCode = useCallback(
    (raw: string): boolean => {
      const code = raw.trim();
      if (!settings || !code) return false;
      const prepack = decodePrepackBarcode(code, settings.prepackPrefix);
      if (prepack) {
        const product = products.find((p) => p.pluCode === prepack.pluCode && p.saleType === 'WEIGHT');
        if (product) {
          cart.addWeight(product, prepack.grams, 'PREPACK_LABEL');
          beep.weight();
          toast(`${product.name} ${prepack.weightKg.toFixed(3)} kg`, 'ok');
          return true;
        }
      }
      const plu = parsePluBarcode(code);
      if (plu !== null) {
        const product = products.find((p) => p.pluCode === plu);
        if (product) {
          addProduct(product, 'PLU_SCAN', parsed.qty);
          return true;
        }
      }
      const product = products.find((p) => p.barcode === code);
      if (product) {
        addProduct(product, 'BARCODE', parsed.qty);
        return true;
      }
      return false;
    },
    [settings, products, cart, toast, addProduct, parsed.qty],
  );

  function onSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    // Que el Enter del lector no "haga clic" en lo que se abra después (ej. el aviso de código no registrado).
    e.preventDefault();
    const text = parsed.text.trim();
    if (!text) return;
    const looksLikeCode = /^\d{6,}$/.test(text) || /^PLU\d+$/i.test(text);
    if (looksLikeCode) {
      if (handleCode(text)) setQuery('');
      else {
        beep.error();
        setQuery('');
        if (user.role === 'OWNER' && /^\d{6,14}$/.test(text)) setUnknownCode(text);
        else toast(`No encuentro el código ${text}`, 'error');
      }
      return;
    }
    const first = visible[0];
    if (first) pickProduct(first, 'SEARCH');
  }

  // Escribir en cualquier parte de la pantalla empieza la búsqueda (así también entra el escáner).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      if (typing || e.ctrlKey || e.metaKey || e.altKey || weighing || byAmount || paying || showPaused || receipt || unknownCode || registering || linking || confirmDiscard) return;
      if (e.key.length === 1) searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [weighing, byAmount, paying, showPaused, receipt, unknownCode, registering, linking, confirmDiscard]);

  // ── Visor del cliente
  useEffect(() => {
    if (!settings || paying || receipt) return;
    if (lines.length === 0) publishDisplay({ kind: 'idle', storeName: settings.storeName });
    else
      publishDisplay({
        kind: 'cart',
        storeName: settings.storeName,
        totalCents: totals.totalCents,
        lines: lines.map((l) => ({ name: l.product.name, imageUrl: l.product.imageUrl, icon: l.product.icon, detail: lineDetail(l), subtotalCents: l.subtotalCents })),
      });
  }, [lines, totals.totalCents, settings, paying, receipt]);

  // ── Pausar / cobrar
  const pause = useMutation({
    mutationFn: (_tabId: string) => api.pauseSale({ saleId: cart.resumeSaleId ?? undefined, customerId: cart.customerId, label: cart.resumeLabel, items: toInputs(lines) }),
    onSuccess: (_res, tabId) => {
      cart.closeTab(tabId);
      setShowPaused(false);
      toast('Venta en espera. La retomas cuando quieras.', 'info');
      void qc.invalidateQueries({ queryKey: ['paused'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const checkout = useMutation({
    mutationFn: (input: { tabId: string; payments: Parameters<typeof api.checkout>[0]['payments']; applyRounding?: boolean; customerId?: number | null }) =>
      api.checkout({ saleId: cart.resumeSaleId ?? undefined, customerId: input.customerId ?? cart.customerId, items: toInputs(lines), payments: input.payments, applyRounding: input.applyRounding }),
    onSuccess: (res, input) => {
      beep.success();
      setPaying(false);
      setPayError(null);
      // Se cierra la venta cobrada; queda activa la del cliente que espera desde antes.
      cart.closeTab(input.tabId);
      setReceipt({ sale: res.sale, lowStock: res.lowStock.map((l) => l.name) });
      const change = res.sale.payments.reduce((s, p) => s + (p.changeCents ?? 0), 0);
      if (settings) publishDisplay({ kind: 'thanks', storeName: settings.storeName, totalCents: res.sale.totalCents, changeCents: change });
      if (settings?.printTicketByDefault) printTicket(res.sale, settings);
      for (const key of ['catalog', 'cash', 'paused', 'orders', 'customers', 'payment-qr']) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e) => {
      beep.error();
      setPayError(errorMessage(e));
    },
  });

  const startPay = useCallback(() => {
    if (lines.length === 0) return;
    if (!open) {
      toast('Abre la caja antes de vender', 'error');
      navigate('/caja');
      return;
    }
    setPayError(null);
    setPaying(true);
  }, [lines.length, open, navigate, toast]);

  useHotkey('F2', (e) => { e.preventDefault(); if (!receipt) startPay(); }, !paying);
  // La pestaña del cliente que se atiende siempre a la vista (con muchas, la tira se desplaza).
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [cart.id, tabSummaries]);

  // Atender a otro cliente sin perder la venta actual (mientras el primero embolsa o busca algo).
  function otherClient() {
    if (!cart.newTab()) {
      beep.error();
      toast(`Ya atiendes a ${MAX_TABS} clientes: cobra o descarta una venta antes de abrir otra`, 'error');
      return;
    }
    setQuery('');
    searchRef.current?.focus();
  }
  const modalOpen = paying || !!weighing || !!byAmount || showPaused || !!receipt || !!unknownCode || !!registering || !!linking || confirmDiscard;
  useHotkey('F4', (e) => { e.preventDefault(); if (lines.length > 0) otherClient(); }, !modalOpen);
  useHotkey('Escape', () => {
    if (receipt) closeReceipt();
  }, !!receipt);
  useHotkey('Enter', () => { if (receipt) closeReceipt(); }, !!receipt);

  function closeReceipt() {
    setReceipt(null);
    setQuery('');
    useScale.getState().setSim(0);
    if (settings) publishDisplay({ kind: 'idle', storeName: settings.storeName });
    searchRef.current?.focus();
  }

  function onWeighed(product: ApiProduct, r: WeighResult) {
    if (r.kind === 'weight') {
      cart.addWeight(product, r.milli, r.method);
      beep.weight();
    } else {
      cart.addAmount(product, r.cents, 'BY_AMOUNT');
      beep.add();
    }
    setWeighing(null);
    setQuery('');
    useScale.getState().setSim(0);
  }

  if (catalog.isPending) return <Spinner label="Cargando productos…" />;
  if (catalog.isError || !settings) return <ErrorBox message={errorMessage(catalog.error)} onRetry={() => catalog.refetch()} />;

  const catIcons = new Map<number, string>();
  for (const c of categories) {
    const sample = products.find((p) => p.categoryId === c.id && p.isQuickAccess && p.imageUrl) ?? products.find((p) => p.categoryId === c.id && p.imageUrl);
    if (sample?.imageUrl) catIcons.set(c.id, sample.imageUrl);
  }

  return (
    <div className="flex h-full">
      {/* ── Productos */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="space-y-3 border-b border-stone-200 bg-white p-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-stone-400" size={22} />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKey}
                placeholder="Buscar o escanear…  (10*pan = 10 panes)"
                className="h-14 w-full rounded-2xl border-2 border-stone-200 bg-stone-50 pl-12 pr-12 text-xl outline-none focus:border-brand-600 focus:bg-white"
                autoFocus
                autoComplete="off"
                spellCheck={false}
              />
              {query && (
                <button onClick={() => { setQuery(''); searchRef.current?.focus(); }} className="absolute right-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-stone-400 hover:bg-stone-200" aria-label="Borrar búsqueda">
                  <X size={20} />
                </button>
              )}
            </div>
            <ScaleChip />
            <div className="flex items-center gap-1 rounded-2xl bg-stone-100 p-1" title="Cantidad rápida: elige y toca el producto">
              <span className="px-2 text-sm font-bold text-stone-500">×</span>
              {MULTIPLIERS.map((m) => (
                <button key={m} onClick={() => setMultiplier(multiplier === m ? 1 : m)} className={cn('h-11 w-11 rounded-xl text-lg font-bold', parsed.qty === m ? 'bg-brand-600 text-white shadow' : 'bg-white text-stone-700 hover:bg-stone-50')}>
                  {m}
                </button>
              ))}
            </div>
          </div>
          {parsed.qty > 1 && <div className="text-sm font-semibold text-brand-700">Cantidad rápida activa: se agregarán {parsed.qty} unidades por toque.</div>}
          <div className="scroll-thin flex gap-2 overflow-x-auto pb-1">
            <CategoryChip active={category === 'all' && !parsed.text} onClick={() => { setCategory('all'); setQuery(''); }} label="Todo" emoji="⭐" />
            <CategoryChip active={category === 'recent' && !parsed.text} onClick={() => { setCategory('recent'); setQuery(''); }} label="Recientes" emoji="🕒" />
            {categories.map((c) => (
              <CategoryChip key={c.id} active={category === c.id && !parsed.text} onClick={() => { setCategory(c.id); setQuery(''); }} label={c.name} image={catIcons.get(c.id)} color={c.color} />
            ))}
          </div>
        </div>

        <div className="scroll-thin flex-1 overflow-y-auto p-3">
          {visible.length === 0 ? (
            category === 'recent' && !parsed.text ? (
              <Empty icon="🕒" title="Aún no hay ventas recientes" hint="Aquí aparecerá lo último que vendas, para repetirlo rápido." />
            ) : (
              <Empty icon="🔎" title="No encontré ese producto" hint="Prueba con otra palabra o revisa el código." />
            )
          ) : (
            <div className="space-y-5">
              {category === 'all' && !parsed.text && isOwner && !products.some((p) => p.isQuickAccess) && (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">Consejo: toca la ☆ de un producto para ponerlo primero en su grupo.</p>
              )}
              {sections.map((sec) => (
                <div key={sec.key}>
                  {sec.title && (
                    <h3 className="mb-2 flex items-baseline gap-2 px-1 text-lg font-extrabold text-stone-700">
                      {sec.title}
                      {sec.hint && <span className="text-sm font-semibold text-stone-400">{sec.hint}</span>}
                    </h3>
                  )}
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
                    {sec.items.map((p) => (
                      <ProductCard
                        key={p.id}
                        product={p}
                        highlight={!!parsed.text && p.id === visible[0]?.id}
                        onPick={() => pickProduct(p)}
                        onAmount={() => setByAmount(p)}
                        onToggleFavorite={isOwner ? () => toggleFavorite.mutate(p) : undefined}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ── Carrito */}
      <aside className="flex w-[390px] shrink-0 flex-col border-l border-stone-200 bg-white">
        <div className="border-b border-stone-200">
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <div className="min-w-0">
              <h2 className="truncate text-xl font-extrabold">{cart.tabs.length > 1 ? tabLabel(cart) : 'Venta actual'}</h2>
              {cart.resumeSaleId && <p className="truncate text-sm font-semibold text-amber-700">Retomando: {cart.resumeLabel ?? `#${cart.resumeSaleId}`}</p>}
            </div>
            <div className="flex shrink-0 gap-1">
              <button onClick={() => setShowPaused(true)} className="relative flex h-10 items-center gap-1 rounded-xl bg-amber-50 px-3 text-sm font-bold text-amber-800 hover:bg-amber-100" title="Ventas en espera">
                <Clock size={18} /> En espera
              </button>
              {(!isEmptyTab(cart) || cart.tabs.length > 1) && (
                <button
                  onClick={() => (lines.length > 0 ? setConfirmDiscard(true) : cart.closeTab(cart.id))}
                  className="grid h-10 w-10 place-items-center rounded-xl text-stone-400 hover:bg-red-50 hover:text-red-600"
                  title="Descartar esta venta"
                >
                  <Trash2 size={20} />
                </button>
              )}
            </div>
          </div>
          {cart.tabs.length > 1 && (
            <div ref={tabsRef} className="scroll-thin flex gap-1.5 overflow-x-auto px-3 pb-3" role="tablist" aria-label="Clientes que se están atendiendo">
              {tabSummaries.map(({ tab, count, totalCents }) => {
                const active = tab.id === cart.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    aria-selected={active}
                    onClick={() => cart.switchTo(tab.id)}
                    className={cn(
                      'flex shrink-0 flex-col items-start rounded-xl border-2 px-3 py-1.5 text-left leading-tight transition',
                      active ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-stone-200 bg-white text-stone-700 hover:border-brand-400',
                    )}
                  >
                    <span className="max-w-[130px] truncate text-sm font-extrabold">{tabLabel(tab)}</span>
                    <span className="tabular text-xs font-semibold text-stone-500">{count === 0 ? 'vacía' : `${formatSoles(totalCents)} · ${count} ${count === 1 ? 'prod.' : 'prods.'}`}</span>
                  </button>
                );
              })}
              <button
                onClick={otherClient}
                disabled={lines.length === 0}
                className="grid w-11 shrink-0 place-items-center rounded-xl border-2 border-dashed border-stone-300 text-stone-500 hover:border-brand-500 hover:text-brand-700 disabled:opacity-40"
                title="Atender a otro cliente (F4)"
                aria-label="Atender a otro cliente"
              >
                <UserPlus size={20} />
              </button>
            </div>
          )}
        </div>

        <div className="scroll-thin flex-1 overflow-y-auto">
          {lines.length === 0 ? (
            <Empty icon="🛒" title="Toca un producto para empezar" hint="O escanea el código de barras." />
          ) : (
            <ul className="divide-y divide-stone-100">
              {lines.map((l) => (
                <li key={l.key} className={cn('flex items-center gap-3 px-3 py-2.5', l.key === cart.lastAddedKey && 'flash')}>
                  <ProductImage imageUrl={l.product.imageUrl} icon={l.product.icon} name={l.product.name} className="h-14 w-14 shrink-0 rounded-xl" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold leading-tight">{l.product.name}</div>
                    <div className="text-sm text-stone-500">{lineDetail(l)}</div>
                    {l.product.saleType !== 'WEIGHT' && l.amountCents === undefined && (
                      <div className="mt-1 flex items-center gap-1">
                        <button onClick={() => cart.setUnits(l.key, l.effectiveMilli / 1000 - 1)} className="grid h-8 w-8 place-items-center rounded-lg bg-stone-100 hover:bg-stone-200" aria-label="Quitar uno"><Minus size={16} /></button>
                        <span className="tabular w-8 text-center font-bold">{l.effectiveMilli / 1000}</span>
                        <button onClick={() => cart.setUnits(l.key, l.effectiveMilli / 1000 + 1)} className="grid h-8 w-8 place-items-center rounded-lg bg-stone-100 hover:bg-stone-200" aria-label="Agregar uno"><Plus size={16} /></button>
                      </div>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="tabular text-lg font-extrabold">{formatSoles(l.subtotalCents)}</div>
                    <button onClick={() => cart.remove(l.key)} className="mt-1 text-stone-400 hover:text-red-600" aria-label="Quitar"><X size={18} /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-stone-200 p-4">
          {totals.roundingCents !== 0 && (
            <div className="mb-1 flex justify-between text-sm text-stone-500">
              <span>Subtotal {formatSoles(totals.subtotalCents)} · redondeo</span>
              <span>{formatSoles(totals.roundingCents)}</span>
            </div>
          )}
          <div className="mb-3 flex items-end justify-between">
            <span className="text-lg font-semibold text-stone-500">Total</span>
            <span className="tabular text-5xl font-extrabold tracking-tight">{formatSoles(totals.totalCents)}</span>
          </div>
          <div className="grid grid-cols-[1fr_2fr] gap-2">
            <Button size="lg" variant="secondary" disabled={lines.length === 0} onClick={otherClient} title="Atender a otro cliente sin perder esta venta (F4)" className="flex-col gap-0.5 px-2 text-sm leading-none">
              <UserPlus size={20} /> Otro cliente <span className="text-[10px] text-stone-400">F4</span>
            </Button>
            <Button size="lg" variant="primary" disabled={lines.length === 0} onClick={startPay} title="F2" className="text-xl">
              Cobrar <span className="rounded bg-white/20 px-1.5 text-xs">F2</span>
            </Button>
          </div>
          {!open && !cash.isPending && <p className="mt-2 text-center text-sm font-semibold text-amber-700">La caja está cerrada: ábrela para cobrar.</p>}
        </div>
      </aside>

      {weighing && <WeighModal product={weighing} settings={settings} onAdd={(r) => onWeighed(weighing, r)} onClose={() => setWeighing(null)} />}
      {byAmount && (
        <UnitAmountModal
          product={byAmount}
          onClose={() => setByAmount(null)}
          onAdd={(cents) => {
            cart.addAmount(byAmount, cents, 'BY_AMOUNT');
            beep.add();
            setByAmount(null);
          }}
        />
      )}
      {paying && (
        <PayModal
          subtotalCents={totals.subtotalCents}
          settings={settings}
          customerId={cart.customerId}
          onCustomer={cart.setCustomer}
          busy={checkout.isPending}
          error={payError}
          onConfirm={(input) => checkout.mutate({ tabId: cart.id, payments: input.payments, applyRounding: input.applyRounding, customerId: input.customerId })}
          onClose={() => { setPaying(false); setPayError(null); }}
        />
      )}
      {showPaused && (
        <PausedModal
          onClose={() => setShowPaused(false)}
          onResume={(sale) => {
            if (!cart.load(sale)) toast(`Ya atiendes a ${MAX_TABS} clientes: cobra o descarta una venta antes de retomar otra`, 'error');
            setShowPaused(false);
          }}
          current={lines.length > 0 ? { label: cart.tabs.length > 1 ? tabLabel(cart) : 'la venta actual', totalCents: totals.totalCents } : null}
          saving={pause.isPending}
          onSaveCurrent={() => pause.mutate(cart.id)}
        />
      )}
      {confirmDiscard && (
        <Modal title={cart.resumeSaleId ? '¿Cerrar esta venta?' : '¿Descartar esta venta?'} onClose={() => setConfirmDiscard(false)}>
          <p className="text-lg">
            {cart.resumeSaleId ? 'Se cierra aquí ' : 'Se borran los productos de '}
            <b>{cart.tabs.length > 1 ? tabLabel(cart) : 'la venta actual'}</b> ({formatSoles(totals.totalCents)}).
          </p>
          {cart.resumeSaleId && <p className="mt-1 text-stone-500">Sigue guardada en Pedidos o En espera: no se borra.</p>}
          <div className="mt-5 grid grid-cols-2 gap-2">
            <Button size="lg" onClick={() => setConfirmDiscard(false)}>No, volver</Button>
            <Button
              size="lg"
              variant="danger"
              autoFocus
              onClick={() => {
                cart.closeTab(cart.id);
                setConfirmDiscard(false);
                searchRef.current?.focus();
              }}
            >
              {cart.resumeSaleId ? 'Sí, cerrar' : 'Sí, descartar'}
            </Button>
          </div>
        </Modal>
      )}
      {unknownCode && (
        <Modal title="Código no registrado" onClose={() => setUnknownCode(null)}>
          <p className="text-lg">No encuentro el código <b className="tabular">{unknownCode}</b> en la bodega.</p>
          <p className="mt-1 text-stone-500">
            Si el producto ya está en la lista con otro código (como los abarrotes de la demo), asígnale este. Si es nuevo, regístralo. En los dos casos se agrega a esta venta.
          </p>
          <div className="mt-5 grid gap-2 sm:grid-cols-2">
            <Button size="lg" variant="primary" onClick={() => { setLinking(unknownCode); setUnknownCode(null); }}>Es un producto que ya existe</Button>
            <Button size="lg" variant="dark" onClick={() => { setRegistering(unknownCode); setUnknownCode(null); }}>Registrar nuevo</Button>
            <Button size="lg" variant="ghost" className="sm:col-span-2" onClick={() => setUnknownCode(null)}>No, cancelar</Button>
          </div>
        </Modal>
      )}
      {linking && (
        <LinkBarcode
          code={linking}
          products={products}
          onClose={() => { setLinking(null); searchRef.current?.focus(); }}
          onLinked={(saved) => {
            setLinking(null);
            cart.addUnits(saved, 1, 'BARCODE');
            beep.add();
            searchRef.current?.focus();
          }}
        />
      )}
      {registering && (
        <BarcodeRegister
          categories={categories}
          products={products}
          initialCode={registering}
          onClose={() => { setRegistering(null); searchRef.current?.focus(); }}
          onRegistered={(saved) => {
            void qc.invalidateQueries({ queryKey: ['catalog'] });
            if (saved.saleType === 'UNIT' || saved.saleType === 'PACK') {
              cart.addUnits(saved, 1, 'BARCODE');
              beep.add();
            }
          }}
        />
      )}
      {receipt && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-3">
          <div className="pop w-full max-w-md rounded-3xl bg-white p-8 text-center shadow-2xl">
            <div className="mx-auto mb-3 grid h-20 w-20 place-items-center rounded-full bg-brand-100 text-5xl">✅</div>
            <h2 className="text-3xl font-extrabold">¡Venta cobrada!</h2>
            <p className="mt-1 text-stone-500">Ticket N° {String(receipt.sale.ticketNumber).padStart(6, '0')} · {formatSoles(receipt.sale.totalCents)}</p>
            {receipt.sale.payments.some((p) => (p.changeCents ?? 0) > 0) && (
              <div className="mt-4 rounded-2xl bg-brand-100 p-4 text-brand-800">
                <div className="font-semibold">Dale de vuelto</div>
                <div className="tabular text-7xl font-extrabold">{formatSoles(receipt.sale.payments.reduce((s, p) => s + (p.changeCents ?? 0), 0))}</div>
              </div>
            )}
            {receipt.lowStock.length > 0 && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">⚠️ Stock bajo: {receipt.lowStock.join(', ')}</p>}
            <div className="mt-5 grid grid-cols-[1fr_2fr] gap-2">
              <Button size="lg" onClick={() => settings && printTicket(receipt.sale, settings)}>
                <Printer size={20} /> Ticket
              </Button>
              <Button size="lg" variant="primary" onClick={closeReceipt} autoFocus>
                Nueva venta <span className="rounded bg-white/20 px-1.5 text-xs">Enter</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Peso en vivo de la balanza, siempre visible mientras se vende. */
function ScaleChip() {
  const scale = useScale();
  const serial = scale.source === 'serial';
  const moving = serial && scale.weightKg > 0 && scale.stableSince === null;
  return (
    <button
      onClick={() => !serial && void scale.connect()}
      title={serial ? `Balanza conectada${scale.lastLine ? ` · última lectura: ${scale.lastLine}` : ''}` : 'Sin balanza: toca para conectarla (Chrome/Edge)'}
      className={cn('flex h-14 min-w-[150px] flex-col items-center justify-center rounded-2xl border-2 px-3 leading-tight', serial ? 'border-brand-600 bg-brand-50' : 'border-stone-200 bg-stone-50 hover:bg-stone-100')}
    >
      <span className="tabular text-xl font-extrabold text-stone-800">⚖️ {scale.weightKg.toFixed(3)} kg</span>
      <span className={cn('text-[11px] font-bold uppercase tracking-wide', serial ? (moving ? 'text-amber-600' : 'text-brand-700') : 'text-stone-400')}>
        {serial ? (moving ? 'moviéndose' : 'balanza conectada') : 'simulador · conectar'}
      </span>
    </button>
  );
}

function lineDetail(l: CartViewLine): string {
  const price = priceLabel(l.product.priceCents, l.product.saleType);
  if (l.amountCents !== undefined) return `${qtyLabel(l.effectiveMilli, l.product.saleType)} · por monto`;
  if (l.product.saleType === 'WEIGHT') return `${qtyLabel(l.effectiveMilli, 'WEIGHT')} × ${price.price}`;
  return `${price.price} ${price.unit}`;
}

function CategoryChip({ active, onClick, label, image, emoji, color }: { active: boolean; onClick: () => void; label: string; image?: string; emoji?: string; color?: string }) {
  return (
    <button onClick={onClick} className={cn('flex shrink-0 items-center gap-2 rounded-2xl border-2 py-1.5 pl-1.5 pr-4 font-bold transition', active ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50')}>
      <span className="grid h-10 w-10 place-items-center rounded-xl text-2xl" style={{ background: active ? undefined : color ? `${color}22` : undefined }}>
        {image ? <img src={image} alt="" className="h-9 w-9 object-contain" /> : emoji}
      </span>
      {label}
    </button>
  );
}

function ProductCard({
  product,
  highlight,
  onPick,
  onAmount,
  onToggleFavorite,
}: {
  product: ApiProduct;
  highlight: boolean;
  onPick: () => void;
  onAmount: () => void;
  /** Solo la dueña: fija o quita el producto de favoritos. */
  onToggleFavorite?: () => void;
}) {
  const { price, unit } = priceLabel(product.priceCents, product.saleType);
  const low = product.trackStock && product.saleType !== 'PACK' && product.stock <= 0;
  return (
    <div className="relative">
      <button onClick={onPick} className={cn('group flex w-full flex-col overflow-hidden rounded-2xl border-2 bg-white text-left shadow-sm transition active:scale-[0.97]', highlight ? 'border-brand-600 ring-4 ring-brand-200' : 'border-stone-200 hover:border-brand-500 hover:shadow-md')}>
        <ProductImage imageUrl={product.imageUrl} icon={product.icon} name={product.name} className="aspect-square w-full bg-stone-50 p-2 transition group-hover:scale-105" />
        <div className="p-2.5 pt-1.5">
          <div className="line-clamp-2 min-h-[2.4em] text-[15px] font-bold leading-tight">{product.name}</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="tabular text-xl font-extrabold text-brand-700">{price}</span>
            <span className="text-xs font-semibold text-stone-500">{unit}</span>
          </div>
        </div>
      </button>
      {product.saleType === 'WEIGHT' && <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-stone-900/80 px-2 py-0.5 text-xs font-bold text-white">⚖️ kg</span>}
      {low && <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">Sin stock</span>}
      {onToggleFavorite ? (
        <button
          onClick={onToggleFavorite}
          className={cn('absolute bottom-2 right-2 grid h-9 w-9 place-items-center rounded-full transition', product.isQuickAccess ? 'text-amber-500 hover:bg-amber-50' : 'text-stone-300 hover:bg-stone-100 hover:text-amber-500')}
          title={product.isQuickAccess ? 'Quitar de favoritos' : 'Fijar como favorito'}
          aria-label={product.isQuickAccess ? 'Quitar de favoritos' : 'Fijar como favorito'}
        >
          <Star size={20} fill={product.isQuickAccess ? 'currentColor' : 'none'} strokeWidth={2.2} />
        </button>
      ) : (
        product.isQuickAccess && <Star size={18} fill="currentColor" className="pointer-events-none absolute bottom-3 right-3 text-amber-500" aria-label="Favorito" />
      )}
      {product.saleType === 'UNIT' && product.sellByAmount && (
        <button onClick={onAmount} className="absolute right-2 top-2 rounded-full bg-amber-400 px-2.5 py-1 text-xs font-extrabold text-amber-950 shadow hover:bg-amber-300" title="Vender por monto (S/)">
          S/
        </button>
      )}
    </div>
  );
}

function PausedModal({
  onClose,
  onResume,
  current,
  saving,
  onSaveCurrent,
}: {
  onClose: () => void;
  onResume: (sale: ApiSale) => void;
  /** La venta que se está atendiendo, si tiene productos: se puede guardar en espera (queda en el servidor). */
  current: { label: string; totalCents: number } | null;
  saving: boolean;
  onSaveCurrent: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isPending } = useQueryPaused();
  const discard = useMutation({
    mutationFn: (id: number) => api.discardSale(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['paused'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Modal title="Ventas en espera" onClose={onClose}>
      {current && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-amber-50 p-3">
          <p className="flex-1 text-sm font-semibold text-amber-900">
            ¿El cliente se va y vuelve más tarde? Guarda {current.label} ({formatSoles(current.totalCents)}) en espera: se puede retomar desde cualquier equipo.
          </p>
          <Button variant="dark" disabled={saving} onClick={onSaveCurrent}>
            <PauseCircle size={18} /> Guardar en espera
          </Button>
        </div>
      )}
      {isPending ? (
        <Spinner />
      ) : !data?.length ? (
        <Empty icon="⏸️" title="No hay ventas en espera" hint="Para atender a otro mientras tanto, usa “Otro cliente” (F4)." />
      ) : (
        <ul className="grid gap-2">
          {data.map((s) => (
            <li key={s.id} className="flex items-center gap-3 rounded-2xl border border-stone-200 p-3">
              <div className="flex -space-x-3">
                {s.items.slice(0, 4).map((i) => (
                  <ProductImage key={i.id} imageUrl={i.imageUrl} icon={i.icon} name={i.name} className="h-12 w-12 rounded-full border-2 border-white bg-stone-50" />
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold">{s.label ?? `Venta #${s.id}`}</div>
                <div className="text-sm text-stone-500">{s.items.length} productos · {relativeTime(s.createdAt)}</div>
              </div>
              <div className="tabular text-xl font-extrabold">{formatSoles(s.totalCents)}</div>
              <Button variant="primary" onClick={() => onResume(s)}>Retomar</Button>
              <button onClick={() => discard.mutate(s.id)} className="grid h-10 w-10 place-items-center rounded-xl text-stone-400 hover:bg-red-50 hover:text-red-600" aria-label="Descartar"><Trash2 size={18} /></button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

import { useQuery } from '@tanstack/react-query';
function useQueryPaused() {
  return useQuery({ queryKey: ['paused'], queryFn: api.pausedSales });
}
