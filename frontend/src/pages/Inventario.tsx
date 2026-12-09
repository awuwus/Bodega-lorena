import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { encodePrepackBarcode, formatSoles, lineSubtotalCents, pluBarcode, searchProducts, toMilli, type ApiProduct } from '@bodega/shared';
import { PackagePlus, Plus, Printer, ScanBarcode, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Barcode } from '../components/Barcode';
import { BarcodeRegister } from '../components/BarcodeRegister';
import { ProductEditor } from '../components/ProductEditor';
import { Button, Card, Empty, ErrorBox, Field, inputClass, PageHeader, ProductImage, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { cn, dateLabel, errorMessage, plain, relativeTime } from '../lib/format';
import { useAuth, useCatalog } from '../lib/hooks';
import { useToast } from '../lib/toast';

type Tab = 'productos' | 'compras' | 'merma' | 'etiquetas';
const TABS: Array<[Tab, string]> = [['productos', '📦 Productos'], ['compras', '🚚 Compras'], ['merma', '🗑️ Merma'], ['etiquetas', '🏷️ Etiquetas']];

export function InventarioPage() {
  const [tab, setTab] = useState<Tab>('productos');
  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader title="Inventario" subtitle="Productos, compras al mayorista, merma y etiquetas."
        actions={<div className="flex rounded-xl bg-stone-200 p-1">{TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={cn('rounded-lg px-4 py-2 font-bold', tab === k ? 'bg-white shadow' : 'text-stone-600')}>{l}</button>)}</div>} />
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {tab === 'productos' && <Productos />}
        {tab === 'compras' && <Compras />}
        {tab === 'merma' && <Merma />}
        {tab === 'etiquetas' && <Etiquetas />}
      </div>
    </div>
  );
}

// ───────────────────────────── Productos ─────────────────────────────

function Productos() {
  const { user } = useAuth();
  const owner = user.role === 'OWNER';
  const catalog = useCatalog();
  const all = useQuery({ queryKey: ['products-all'], queryFn: () => api.products(owner), enabled: owner });
  const products = owner ? (all.data ?? []) : catalog.products;
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<number | 'all'>('all');
  const [onlyLow, setOnlyLow] = useState(false);
  // Compañía (o marca, si no se conoce la compañía) para saber a quién pedirle.
  const [maker, setMaker] = useState('all');
  const [editing, setEditing] = useState<ApiProduct | 'new' | null>(null);
  const [scanning, setScanning] = useState(false);

  const makerOf = (p: ApiProduct) => p.manufacturer || p.brand || '';
  // Solo se ofrecen las compañías de la categoría elegida.
  const makers = useMemo(() => {
    const inCat = cat === 'all' ? products : products.filter((p) => p.categoryId === cat);
    return [...new Set(inCat.map(makerOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  }, [products, cat]);
  const makerValue = makers.includes(maker) || maker === 'none' ? maker : 'all';

  const list = useMemo(() => {
    let l = q.trim() ? searchProducts(products, q, 200) : products;
    if (cat !== 'all') l = l.filter((p) => p.categoryId === cat);
    if (makerValue === 'none') l = l.filter((p) => !makerOf(p));
    else if (makerValue !== 'all') l = l.filter((p) => makerOf(p) === makerValue);
    if (onlyLow) l = l.filter(isLow);
    return l;
  }, [products, q, cat, makerValue, onlyLow]);
  const lowCount = products.filter((p) => p.isActive && isLow(p)).length;

  if (catalog.isPending || (owner && all.isPending)) return <Spinner />;
  if (catalog.isError) return <ErrorBox message={errorMessage(catalog.error)} onRetry={() => catalog.refetch()} />;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input className={cn(inputClass, 'max-w-xs')} placeholder="🔎 Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={cn(inputClass, 'max-w-48')} value={cat} onChange={(e) => setCat(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
          <option value="all">Todas las categorías</option>
          {catalog.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className={cn(inputClass, 'max-w-56')} value={makerValue} onChange={(e) => setMaker(e.target.value)} aria-label="Compañía o marca">
          <option value="all">Todas las compañías</option>
          {makers.map((m) => <option key={m} value={m}>{m}</option>)}
          <option value="none">Sin compañía</option>
        </select>
        <button onClick={() => setOnlyLow((v) => !v)} className={cn('h-11 rounded-xl border-2 px-4 font-bold', onlyLow ? 'border-red-500 bg-red-50 text-red-700' : 'border-stone-200 bg-white')}>⚠️ Stock bajo ({lowCount})</button>
        {owner && (
          <div className="ml-auto flex gap-2">
            <Button onClick={() => setEditing('new')}><Plus size={18} /> Nuevo a mano</Button>
            <Button variant="primary" size="lg" onClick={() => setScanning(true)}><ScanBarcode size={22} /> Registrar con lector</Button>
          </div>
        )}
      </div>
      {list.length === 0 ? <Empty icon="📭" title="No hay productos con ese filtro" /> : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
          {list.map((p) => {
            const low = isLow(p);
            const pct = p.saleType === 'PACK' ? 0 : p.minStock > 0 ? Math.min(100, (p.stock / (p.minStock * 3)) * 100) : p.stock > 0 ? 100 : 0;
            return (
              <button key={p.id} onClick={() => setEditing(p)} className={cn('flex gap-3 rounded-2xl border-2 bg-white p-3 text-left shadow-sm transition hover:border-brand-500', low ? 'border-red-200' : 'border-stone-200', !p.isActive && 'opacity-50')}>
                <ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-20 w-20 shrink-0 rounded-xl bg-stone-50" />
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 font-bold leading-tight">{p.name}</div>
                  {(p.manufacturer || p.brand) && <div className="truncate text-xs text-stone-500">🏭 {p.manufacturer ?? p.brand}</div>}
                  <div className="tabular text-brand-700"><b>{formatSoles(p.priceCents)}</b> <span className="text-xs text-stone-500">{p.saleType === 'WEIGHT' ? '/kg' : 'c/u'}</span></div>
                  {p.saleType === 'PACK' ? <div className="mt-1 text-xs text-stone-400">Pack · descuenta ingredientes</div> : !p.trackStock ? <div className="mt-1 text-xs font-semibold text-stone-400">Sin control de stock</div> : (
                    <>
                      <div className={cn('tabular mt-1 text-sm font-bold', low ? 'text-red-600' : 'text-stone-600')}>{p.saleType === 'WEIGHT' ? `${p.stock.toFixed(1)} kg` : `${p.stock} u`}{low && ' ⚠️'}</div>
                      <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-stone-100"><div className={cn('h-full rounded-full', low ? 'bg-red-500' : 'bg-brand-500')} style={{ width: `${pct}%` }} /></div>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
      {scanning && <BarcodeRegister categories={catalog.categories} products={products} onClose={() => setScanning(false)} />}
      {editing && <ProductEditor product={editing === 'new' ? null : editing} categories={catalog.categories} allProducts={products} onClose={() => setEditing(null)} />}
    </>
  );
}

// ───────────────────────────── Compras ─────────────────────────────

interface Row { productId: number; quantity: string; cost: string; price: string }

function Compras() {
  const { products, byId } = useCatalog();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [supplier, setSupplier] = useState('');
  const [paidFromCash, setPaidFromCash] = useState(false);
  const [search, setSearch] = useState('');
  const history = useQuery({ queryKey: ['stock-entries'], queryFn: () => api.stockEntries(10) });
  const results = useMemo(() => (search.trim() ? searchProducts(products.filter((p) => p.saleType !== 'PACK'), search, 6) : []), [products, search]);
  const owner = user.role === 'OWNER';

  const total = rows.reduce((s, r) => s + Math.round((Number(r.quantity.replace(',', '.')) || 0) * (Number(r.cost.replace(',', '.')) || 0) * 100), 0);
  const valid = rows.length > 0 && rows.every((r) => Number(r.quantity.replace(',', '.')) > 0 && r.cost !== '');

  const save = useMutation({
    mutationFn: () => api.createStockEntry({
      supplier: supplier || null,
      paidFromCash,
      items: rows.map((r) => ({
        productId: r.productId,
        quantity: Number(r.quantity.replace(',', '.')),
        unitCostCents: Math.round(Number(r.cost.replace(',', '.')) * 100),
        ...(owner && r.price !== '' && { newPriceCents: Math.round(Number(r.price.replace(',', '.')) * 100) }),
      })),
    }),
    onSuccess: () => { toast('Compra registrada. Stock y costos actualizados.', 'ok'); setRows([]); setSupplier(''); for (const k of ['catalog', 'products-all', 'stock-entries', 'cash']) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const setRow = (i: number, c: Partial<Row>) => setRows((a) => a.map((r, j) => (j === i ? { ...r, ...c } : r)));

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <Card>
        <h2 className="mb-3 flex items-center gap-2 text-xl font-extrabold"><PackagePlus /> Registrar compra al mayorista</h2>
        <div className="relative mb-3 max-w-md">
          <input className={inputClass} placeholder="➕ Buscar producto que compraste…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {results.length > 0 && (
            <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl">
              {results.map((p) => (
                <li key={p.id}><button className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-brand-50" onClick={() => { if (!rows.some((r) => r.productId === p.id)) setRows((a) => [...a, { productId: p.id, quantity: '', cost: p.costCents ? plain(p.costCents) : '', price: '' }]); setSearch(''); }}>
                  <ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-9 w-9 rounded-lg" /><span className="flex-1 font-semibold">{p.name}</span><Plus size={16} /></button></li>
              ))}
            </ul>
          )}
        </div>
        {rows.length === 0 ? <Empty icon="🚚" title="Agrega los productos que llegaron" hint="Pon cuánto compraste y a cuánto te salió cada uno." /> : (
          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_110px_110px_110px_40px] gap-2 px-1 text-xs font-bold uppercase text-stone-400"><span>Producto</span><span>Cantidad</span><span>Costo c/u</span><span>{owner ? 'Nuevo precio' : ''}</span><span /></div>
            {rows.map((r, i) => {
              const p = byId.get(r.productId);
              if (!p) return null;
              return (
                <div key={r.productId} className="grid grid-cols-[1fr_110px_110px_110px_40px] items-center gap-2">
                  <div className="flex items-center gap-2"><ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-10 w-10 rounded-lg" /><div><div className="font-bold leading-tight">{p.name}</div><div className="text-xs text-stone-400">{p.saleType === 'WEIGHT' ? 'kg' : 'unidades'}{!p.trackStock && ' · solo actualiza el costo'}</div></div></div>
                  <input className={inputClass} inputMode="decimal" placeholder="0" value={r.quantity} onChange={(e) => setRow(i, { quantity: e.target.value.replace(/[^\d.,]/g, '') })} />
                  <input className={inputClass} inputMode="decimal" placeholder="0.00" value={r.cost} onChange={(e) => setRow(i, { cost: e.target.value.replace(/[^\d.,]/g, '') })} />
                  {owner ? <input className={inputClass} inputMode="decimal" placeholder={plain(p.priceCents)} value={r.price} onChange={(e) => setRow(i, { price: e.target.value.replace(/[^\d.,]/g, '') })} /> : <span />}
                  <button onClick={() => setRows((a) => a.filter((_, j) => j !== i))} className="text-stone-400 hover:text-red-600"><Trash2 size={18} /></button>
                </div>
              );
            })}
            <div className="grid gap-3 pt-3 sm:grid-cols-2">
              <Field label="Proveedor (opcional)"><input className={inputClass} value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Ej. Mercado mayorista" /></Field>
              <label className="flex items-end gap-2 pb-3 font-semibold"><input type="checkbox" className="h-5 w-5 accent-green-600" checked={paidFromCash} onChange={(e) => setPaidFromCash(e.target.checked)} /> Pagué con efectivo de la caja</label>
            </div>
            <div className="flex items-center justify-between border-t border-stone-200 pt-3"><div><span className="text-stone-500">Total de la compra </span><b className="tabular text-3xl">{formatSoles(total)}</b></div><Button variant="primary" size="lg" disabled={!valid || save.isPending} onClick={() => save.mutate()}>Guardar compra</Button></div>
          </div>
        )}
      </Card>
      <Card>
        <h3 className="mb-2 font-extrabold">Últimas compras</h3>
        {history.isPending ? <Spinner /> : !history.data?.length ? <p className="text-stone-500">Aún no hay compras.</p> : (
          <ul className="space-y-3">{history.data.map((e) => (
            <li key={e.id} className="rounded-xl bg-stone-50 p-3"><div className="flex justify-between"><b>{e.supplier ?? 'Compra'}</b><b className="tabular">{formatSoles(e.totalCents)}</b></div><div className="text-xs text-stone-400">{dateLabel(e.createdAt, true)}{e.userName && ` · por ${e.userName}`}{e.paidFromCash && ' · pagado con la caja'}</div><div className="mt-1 text-sm text-stone-600">{e.items.map((i) => `${i.name} ${i.quantity}${i.saleType === 'WEIGHT' ? ' kg' : ''}`).join(' · ')}</div></li>
          ))}</ul>
        )}
      </Card>
    </div>
  );
}

/** Stock bajo: solo cuenta lo que controla stock (lo del mercado no se registra). */
function isLow(p: ApiProduct): boolean {
  return p.trackStock && p.saleType !== 'PACK' && p.stock <= p.minStock;
}

// ───────────────────────────── Merma ─────────────────────────────

function Merma() {
  const { products } = useCatalog();
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [product, setProduct] = useState<ApiProduct | null>(null);
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const waste = useQuery({ queryKey: ['waste'], queryFn: () => api.wasteList(30) });
  const results = useMemo(() => (search.trim() ? searchProducts(products.filter((p) => p.saleType !== 'PACK'), search, 6) : []), [products, search]);
  const save = useMutation({
    mutationFn: () => api.createWaste({ productId: product!.id, quantity: Number(quantity.replace(',', '.')), reason }),
    onSuccess: (r) => { toast(`Merma registrada: pérdida de ${formatSoles(r.lossCents)}`, 'ok'); setProduct(null); setQuantity(''); setReason(''); for (const k of ['catalog', 'products-all', 'waste']) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
      <Card className="space-y-3">
        <h2 className="text-xl font-extrabold">Registrar merma</h2>
        <p className="text-sm text-stone-500">Fruta malograda, producto vencido o roto. Queda como pérdida y, si el producto controla stock, se descuenta.</p>
        {product ? (
          <div className="flex items-center gap-3 rounded-xl bg-stone-50 p-2"><ProductImage imageUrl={product.imageUrl} icon={product.icon} name={product.name} className="h-12 w-12 rounded-lg" /><b className="flex-1">{product.name}</b><button className="text-stone-400" onClick={() => setProduct(null)}>✕</button></div>
        ) : (
          <div className="relative"><input className={inputClass} placeholder="🔎 Producto…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {results.length > 0 && <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl">{results.map((p) => <li key={p.id}><button className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-brand-50" onClick={() => { setProduct(p); setSearch(''); }}><ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-9 w-9 rounded-lg" /><span className="font-semibold">{p.name}</span></button></li>)}</ul>}
          </div>
        )}
        <Field label={product?.saleType === 'WEIGHT' ? 'Cantidad (kg)' : 'Cantidad (unidades)'}><input className={inputClass} inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/[^\d.,]/g, ''))} /></Field>
        <Field label="Motivo"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="flex flex-wrap gap-2">{['Se malogró', 'Vencido', 'Se cayó / roto', 'Muy maduro'].map((r) => <button key={r} onClick={() => setReason(r)} className="rounded-full bg-stone-100 px-3 py-1.5 text-sm font-semibold hover:bg-stone-200">{r}</button>)}</div>
        <Button variant="primary" size="lg" className="w-full" disabled={!product || !(Number(quantity.replace(',', '.')) > 0) || reason.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>Registrar merma</Button>
      </Card>
      <Card>
        <h3 className="mb-2 font-extrabold">Últimas mermas</h3>
        {waste.isPending ? <Spinner /> : !waste.data?.length ? <p className="text-stone-500">Sin mermas registradas.</p> : (
          <ul className="divide-y divide-stone-100">{waste.data.map((w) => (
            <li key={w.id} className="flex items-center gap-3 py-2"><ProductImage imageUrl={w.imageUrl} icon={w.icon} name={w.name} className="h-10 w-10 rounded-lg" /><div className="flex-1"><div className="font-bold">{w.name}</div><div className="text-sm text-stone-500">{w.reason} · {relativeTime(w.recordedAt)}{w.userName && ` · por ${w.userName}`}</div></div><div className="text-right"><div className="tabular font-bold">{w.quantity}{w.saleType === 'WEIGHT' ? ' kg' : ' u'}</div><div className="tabular text-sm text-red-600">−{formatSoles(w.lossCents)}</div></div></li>
          ))}</ul>
        )}
      </Card>
    </div>
  );
}

// ───────────────────────────── Etiquetas ─────────────────────────────

function Etiquetas() {
  const { products, settings } = useCatalog();
  const weighed = products.filter((p) => p.saleType === 'WEIGHT' && p.pluCode);
  const [mode, setMode] = useState<'plu' | 'bolsas'>('bolsas');
  const [productId, setProductId] = useState<number | null>(null);
  const [kg, setKg] = useState('1');
  const [copies, setCopies] = useState('6');
  const chosen = weighed.find((p) => p.id === (productId ?? weighed[0]?.id)) ?? null;
  const prefix = settings?.prepackPrefix ?? '21';

  let ean = '';
  let error = '';
  const kgNum = Number(kg.replace(',', '.'));
  if (chosen?.pluCode && kgNum > 0) {
    try { ean = encodePrepackBarcode(chosen.pluCode, kgNum, prefix); } catch (e) { error = errorMessage(e); }
  }
  const total = chosen && kgNum > 0 ? lineSubtotalCents(toMilli(kgNum), chosen.priceCents) : 0;

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <div className="flex rounded-xl bg-stone-200 p-1">
          <button onClick={() => setMode('bolsas')} className={cn('rounded-lg px-4 py-2 font-bold', mode === 'bolsas' ? 'bg-white shadow' : 'text-stone-600')}>🛍️ Bolsas pre-pesadas</button>
          <button onClick={() => setMode('plu')} className={cn('rounded-lg px-4 py-2 font-bold', mode === 'plu' ? 'bg-white shadow' : 'text-stone-600')}>📋 Hoja de códigos PLU</button>
        </div>
        <Button className="ml-auto" variant="primary" onClick={() => window.print()}><Printer size={18} /> Imprimir</Button>
      </div>

      {mode === 'bolsas' ? (
        <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
          <Card className="space-y-3">
            <p className="text-sm text-stone-500">Pesa varias bolsas del mismo tamaño (ej. 1 kg de papa), imprime las etiquetas y pégalas. El código guarda el <b>peso</b>, no el precio: si el precio cambia, se cobra con el precio del día.</p>
            <Field label="Producto"><select className={inputClass} value={chosen?.id ?? ''} onChange={(e) => setProductId(Number(e.target.value))}>{weighed.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
            <Field label="Peso de cada bolsa (kg)"><input className={inputClass} value={kg} onChange={(e) => setKg(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" /></Field>
            <Field label="Cantidad de etiquetas"><input className={inputClass} value={copies} onChange={(e) => setCopies(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
            {error && <p className="text-sm font-semibold text-red-600">{error}</p>}
          </Card>
          <div id="print-sheet" className="flex flex-wrap content-start gap-2 rounded-2xl bg-stone-200/60 p-3">
            {ean && chosen && Array.from({ length: Math.min(60, Number(copies) || 1) }, (_, i) => (
              <div key={i} className="flex h-[32mm] w-[52mm] flex-col items-center justify-center rounded-md border border-stone-400 bg-white p-1 text-center text-black">
                <div className="text-[13px] font-extrabold leading-none">{chosen.name}</div>
                <div className="text-[11px]">{kgNum.toFixed(3)} kg · {formatSoles(total)}</div>
                <Barcode value={ean} format="EAN13" height={34} width={1.4} />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div>
          <p className="mb-3 text-sm text-stone-500">Imprime esta hoja y plastifícala junto a la balanza: el cajero escanea el producto que está pesando y la pantalla de pesaje se abre sola.</p>
          <div id="print-sheet" className="grid grid-cols-3 gap-3 rounded-2xl bg-white p-4 sm:grid-cols-4">
            {weighed.map((p) => (
              <div key={p.id} className="flex flex-col items-center rounded-xl border border-stone-300 p-2 text-center text-black">
                <ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-20 w-20" />
                <div className="font-extrabold leading-tight">{p.name}</div>
                <Barcode value={pluBarcode(p.pluCode!)} format="CODE128" height={36} width={1.3} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
