import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { marginPercent, type ApiCategory, type ApiProduct, type ProductInput, type SaleType } from '@bodega/shared';
import { Camera, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { cn, dateLabel, errorMessage, formatSoles, plain } from '../lib/format';
import { resizeImageToDataUrl } from '../lib/image';
import { useToast } from '../lib/toast';
import { Barcode } from './Barcode';
import { Button, Field, inputClass, Modal, ProductImage } from './ui';

const CAT_COLORS = ['#16a34a', '#2563eb', '#dc2626', '#f59e0b', '#9333ea', '#0891b2', '#db2777', '#78716c'];

const num = (v: string) => Number(v.replace(',', '.'));

export interface ProductDraft {
  barcode?: string;
  name?: string;
  imageDataUrl?: string | null;
  imageCredit?: string | null;
  brand?: string | null;
  manufacturer?: string | null;
}

export function ProductEditor({
  product,
  categories,
  allProducts,
  onClose,
  initial,
  onSaved,
}: {
  product: ApiProduct | null;
  categories: ApiCategory[];
  allProducts: ApiProduct[];
  onClose: () => void;
  /** Datos de arranque para un producto nuevo (p. ej. lo que se leyó con el lector). */
  initial?: ProductDraft;
  onSaved?: (product: ApiProduct) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const isNew = product === null;

  const [name, setName] = useState(product?.name ?? initial?.name ?? '');
  // Lo escaneado con el lector suele ser un abarrote: "Abarrotes" o, si no existe, la primera categoría por unidad.
  const defaultCategory =
    (initial?.barcode
      ? (categories.find((c) => c.name.toLowerCase().startsWith('abarrote')) ?? categories.find((c) => c.defaultSaleType === 'UNIT'))
      : undefined) ?? categories[0];
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? defaultCategory?.id ?? 0);
  const [saleType, setSaleType] = useState<SaleType>(product?.saleType ?? 'UNIT');
  const [price, setPrice] = useState(product ? plain(product.priceCents) : '');
  const [cost, setCost] = useState(product ? plain(product.costCents ?? 0) : '');
  const [stock, setStock] = useState(product ? String(product.stock) : '0');
  const [minStock, setMinStock] = useState(product ? String(product.minStock) : '0');
  // null = sigue al tipo de venta (lo que se pesa viene del mercado y no se controla) hasta que la dueña lo cambie.
  const [track, setTrack] = useState<boolean | null>(product ? product.trackStock : null);
  const [barcode, setBarcode] = useState(product?.barcode ?? initial?.barcode ?? '');
  const [brand, setBrand] = useState(product?.brand ?? initial?.brand ?? '');
  const [manufacturer, setManufacturer] = useState(product?.manufacturer ?? initial?.manufacturer ?? '');
  const detected = Boolean(initial?.brand || initial?.manufacturer);
  const [newCat, setNewCat] = useState<{ name: string; type: 'UNIT' | 'WEIGHT'; color: string } | null>(null);
  const [icon, setIcon] = useState(product?.icon ?? '');
  const [aliases, setAliases] = useState((product?.aliases ?? []).join(', '));
  const [quick, setQuick] = useState(product?.isQuickAccess ?? false);
  const [byAmount, setByAmount] = useState(product?.sellByAmount ?? false);
  const [active, setActive] = useState(product?.isActive ?? true);
  const [components, setComponents] = useState(product?.components ?? []);
  const [image, setImage] = useState(product?.imageUrl ?? initial?.imageDataUrl ?? null);
  // Producto nuevo: la foto se sube recién después de crearlo.
  const [pendingImage, setPendingImage] = useState<{ dataUrl: string; credit: string | null } | null>(
    initial?.imageDataUrl ? { dataUrl: initial.imageDataUrl, credit: initial.imageCredit ?? null } : null,
  );
  const priceRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Con el lector: si ya vino el nombre, se salta directo al precio.
    if (product) return;
    (initial?.name ? priceRef : nameRef).current?.focus();
  }, [product, initial?.name]);

  const tracksStock = saleType !== 'PACK' && (track ?? saleType !== 'WEIGHT');
  const priceCents = Math.round(num(price) * 100) || 0;
  const costCents = Math.round(num(cost) * 100) || 0;
  const margin = marginPercent(costCents, priceCents);
  const history = useQuery({ queryKey: ['price-history', product?.id], queryFn: () => api.priceHistory(product!.id), enabled: !isNew });

  const save = useMutation({
    mutationFn: async () => {
      const input: ProductInput = {
        name: name.trim(),
        categoryId,
        saleType,
        priceCents,
        costCents,
        ...(saleType !== 'PACK' && { trackStock: tracksStock }),
        ...(tracksStock && { stock: num(stock) || 0, minStock: num(minStock) || 0 }),
        barcode: barcode.trim() || null,
        icon: icon.trim() || null,
        brand: brand.trim() || null,
        manufacturer: manufacturer.trim() || null,
        aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean),
        isQuickAccess: quick,
        sellByAmount: saleType === 'UNIT' && byAmount,
        isActive: active,
        ...(saleType === 'PACK' && { components }),
      };
      if (!isNew) return api.updateProduct(product.id, input);
      let created = await api.createProduct(input);
      if (pendingImage) {
        try {
          created = await api.uploadProductImage(created.id, pendingImage.dataUrl, pendingImage.credit);
        } catch {
          toast('El producto se guardó, pero la foto no se pudo subir', 'error');
        }
      }
      return created;
    },
    onSuccess: (saved) => {
      toast(isNew ? `“${saved.name}” registrado` : 'Cambios guardados', 'ok');
      for (const k of ['catalog', 'products-all']) void qc.invalidateQueries({ queryKey: [k] });
      if (onSaved) onSaved(saved);
      else onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const createCat = useMutation({
    mutationFn: () => api.createCategory({ name: newCat!.name.trim(), defaultSaleType: newCat!.type, color: newCat!.color }),
    onSuccess: (c) => {
      toast(`Categoría “${c.name}” creada`, 'ok');
      void qc.invalidateQueries({ queryKey: ['catalog'] });
      setCategoryId(c.id);
      if (isNew) setSaleType(c.defaultSaleType);
      setNewCat(null);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteProduct(product!.id),
    onSuccess: () => { toast('Producto desactivado', 'ok'); for (const k of ['catalog', 'products-all']) void qc.invalidateQueries({ queryKey: [k] }); onClose(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  async function upload(file: File) {
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      if (isNew) {
        setPendingImage({ dataUrl, credit: null });
        setImage(dataUrl);
        return;
      }
      const updated = await api.uploadProductImage(product!.id, dataUrl);
      setImage(updated.imageUrl);
      toast('Foto guardada', 'ok');
      for (const k of ['catalog', 'products-all']) void qc.invalidateQueries({ queryKey: [k] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  }

  const packable = allProducts.filter((p) => p.saleType !== 'PACK' && p.id !== product?.id);
  const valid = name.trim().length > 0 && categoryId > 0 && priceCents > 0 && (saleType !== 'PACK' || components.length > 0);

  return (
    <Modal wide title={isNew ? 'Nuevo producto' : product.name} onClose={onClose}
      footer={<div className="flex items-center gap-2">
        {!isNew && <Button variant="ghost" onClick={() => confirm('¿Desactivar este producto? Dejará de aparecer al vender, pero las ventas pasadas se conservan.') && remove.mutate()}><Trash2 size={16} /> Desactivar</Button>}
        <Button className="ml-auto" onClick={onClose}>Cancelar</Button>
        <Button variant="primary" size="lg" disabled={!valid || save.isPending} onClick={() => save.mutate()}>Guardar</Button>
      </div>}>
      <div className="grid gap-5 md:grid-cols-[220px_1fr]">
        <div className="space-y-2 text-center">
          <ProductImage imageUrl={image} icon={icon || null} name={name} className="mx-auto h-48 w-48 rounded-2xl bg-stone-50" />
          {(
            <>
              <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
              <Button className="w-full" onClick={() => fileRef.current?.click()}><Camera size={18} /> Tomar / subir foto</Button>
              <p className="text-xs text-stone-400">{isNew ? (pendingImage ? (pendingImage.credit ?? 'Foto propia de la bodega') : 'Sin foto: se usa el ícono') : (product.imageCredit ?? 'Sin foto: se usa el ícono')}</p>
            </>
          )}
          {barcode && saleType !== 'WEIGHT' && /^\d{13}$/.test(barcode) && <div className="flex justify-center"><Barcode value={barcode} format="EAN13" height={40} width={1.5} /></div>}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="Nombre"><input ref={nameRef} className={inputClass} value={name} onChange={(e) => setName(e.target.value)} /></Field></div>
          <Field label="Categoría">
            <select className={inputClass} value={categoryId} onChange={(e) => (e.target.value === 'new' ? setNewCat({ name: '', type: 'UNIT', color: CAT_COLORS[0]! }) : setCategoryId(Number(e.target.value)))}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="new">➕ Nueva categoría…</option>
            </select>
          </Field>
          {newCat && (
            <div className="space-y-2 rounded-xl border-2 border-brand-200 bg-brand-50 p-3 sm:col-span-2">
              <div className="font-semibold">Nueva categoría</div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input autoFocus className={inputClass} placeholder="Ej. Gaseosas" maxLength={40} value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && newCat.name.trim() && createCat.mutate()} />
                <select className={inputClass} value={newCat.type} onChange={(e) => setNewCat({ ...newCat, type: e.target.value as 'UNIT' | 'WEIGHT' })}>
                  <option value="UNIT">Se vende por unidad</option><option value="WEIGHT">Se vende por peso</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {CAT_COLORS.map((c) => (
                  <button key={c} type="button" aria-label={`Color ${c}`} onClick={() => setNewCat({ ...newCat, color: c })} className={cn('h-8 w-8 rounded-full border-2', newCat.color === c ? 'border-stone-900 ring-2 ring-white' : 'border-transparent')} style={{ background: c }} />
                ))}
                <span className="ml-auto flex gap-2">
                  <Button onClick={() => setNewCat(null)}>Cancelar</Button>
                  <Button variant="primary" disabled={!newCat.name.trim() || createCat.isPending} onClick={() => createCat.mutate()}>Crear categoría</Button>
                </span>
              </div>
            </div>
          )}
          <Field label="Marca" hint={detected && initial?.brand ? 'Detectada con Open Food Facts' : undefined}>
            <input className={inputClass} value={brand} maxLength={80} placeholder="Ej. Inca Kola" onChange={(e) => setBrand(e.target.value)} />
          </Field>
          <Field label="Compañía" hint={detected && initial?.manufacturer ? 'Detectada con Open Food Facts' : detected ? 'No se encontró la compañía: puedes escribirla' : undefined}>
            <input className={inputClass} value={manufacturer} maxLength={80} placeholder="Ej. The Coca-Cola Company" onChange={(e) => setManufacturer(e.target.value)} />
          </Field>
          <Field label="Cómo se vende">
            <select className={inputClass} value={saleType} onChange={(e) => setSaleType(e.target.value as SaleType)} disabled={!isNew}>
              <option value="UNIT">Por unidad</option><option value="WEIGHT">Por peso (kg)</option><option value="PACK">Pack / combo</option>
            </select>
          </Field>
          <Field label={saleType === 'WEIGHT' ? 'Precio por kilo (S/)' : 'Precio de venta (S/)'}><input ref={priceRef} className={cn(inputClass, 'font-bold')} value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" onKeyDown={(e) => e.key === 'Enter' && document.getElementById('product-cost')?.focus()} /></Field>
          <Field label="Costo (S/)" hint={margin === null ? undefined : `Margen: ${margin}%${priceCents <= costCents ? ' ⚠️ vendes a pérdida' : ''}`}><input id="product-cost" className={inputClass} value={cost} onChange={(e) => setCost(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" onKeyDown={(e) => e.key === 'Enter' && valid && !save.isPending && save.mutate()} /></Field>
          {saleType !== 'PACK' && (
            <label className="flex items-start gap-3 rounded-xl bg-stone-50 p-3 sm:col-span-2">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-green-600" checked={tracksStock} onChange={(e) => setTrack(e.target.checked)} />
              <span>
                <span className="font-semibold">Controlar stock</span>
                <span className="block text-sm text-stone-500">Apágalo si no vas a registrar las compras (ej. lo del mercado): no se descuenta al vender ni aparecen avisos de “Sin stock”.</span>
              </span>
            </label>
          )}
          {tracksStock && (
            <>
              <Field label={saleType === 'WEIGHT' ? 'Stock actual (kg)' : 'Stock actual (unidades)'}><input className={inputClass} value={stock} onChange={(e) => setStock(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" /></Field>
              <Field label="Avisar cuando quede menos de"><input className={inputClass} value={minStock} onChange={(e) => setMinStock(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" /></Field>
            </>
          )}
          <Field label="Código de barras" hint={saleType === 'WEIGHT' ? 'Opcional: el PLU se genera solo' : undefined}><input className={inputClass} value={barcode} onChange={(e) => setBarcode(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></Field>
          <Field label="Ícono de respaldo (emoji)"><input className={inputClass} value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={4} /></Field>
          <div className="sm:col-span-2"><Field label="Otros nombres para buscarlo" hint="Separados por coma. Ej: leche, lechita"><input className={inputClass} value={aliases} onChange={(e) => setAliases(e.target.value)} /></Field></div>
          <div className="flex flex-wrap gap-4 sm:col-span-2">
            <label className="flex items-center gap-2 font-semibold"><input type="checkbox" className="h-5 w-5 accent-green-600" checked={quick} onChange={(e) => setQuick(e.target.checked)} /> ⭐ Favorito (primero en su grupo al vender)</label>
            {saleType === 'UNIT' && <label className="flex items-center gap-2 font-semibold"><input type="checkbox" className="h-5 w-5 accent-green-600" checked={byAmount} onChange={(e) => setByAmount(e.target.checked)} /> Se vende “por monto” (pan, huevos)</label>}
            {!isNew && <label className="flex items-center gap-2 font-semibold"><input type="checkbox" className="h-5 w-5 accent-green-600" checked={active} onChange={(e) => setActive(e.target.checked)} /> Activo</label>}
          </div>

          {saleType === 'PACK' && (
            <div className="rounded-2xl border border-stone-200 p-3 sm:col-span-2">
              <p className="mb-2 font-bold">¿Qué trae el pack?</p>
              {components.map((c, i) => (
                <div key={i} className="mb-2 flex gap-2">
                  <select className={inputClass} value={c.productId} onChange={(e) => setComponents((a) => a.map((x, j) => (j === i ? { ...x, productId: Number(e.target.value) } : x)))}>{packable.map((p) => <option key={p.id} value={p.id}>{p.name}{p.saleType === 'WEIGHT' ? ' (kg)' : ''}</option>)}</select>
                  <input className={cn(inputClass, 'w-28')} value={c.quantity} onChange={(e) => setComponents((a) => a.map((x, j) => (j === i ? { ...x, quantity: num(e.target.value) || 0 } : x)))} inputMode="decimal" />
                  <Button variant="ghost" onClick={() => setComponents((a) => a.filter((_, j) => j !== i))}>✕</Button>
                </div>
              ))}
              <Button size="sm" onClick={() => packable[0] && setComponents((a) => [...a, { productId: packable[0]!.id, quantity: 1 }])}>+ Agregar ingrediente</Button>
            </div>
          )}

          {!isNew && history.data && history.data.length > 0 && (
            <div className="rounded-2xl bg-stone-50 p-3 sm:col-span-2">
              <p className="mb-1 font-bold">Historial de precios</p>
              <ul className="text-sm">
                {history.data.slice(0, 6).map((h) => (
                  <li key={h.id} className="flex justify-between border-t border-stone-200 py-1 first:border-0">
                    <span className="text-stone-500">{dateLabel(h.changedAt)}</span>
                    <span className="tabular">{formatSoles(h.oldPriceCents)} → <b>{formatSoles(h.newPriceCents)}</b> <span className="text-stone-400">(costo {formatSoles(h.newCostCents)})</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
