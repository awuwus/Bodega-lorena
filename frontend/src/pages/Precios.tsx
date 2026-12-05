import { useMutation, useQueryClient } from '@tanstack/react-query';
import { marginPercent, type PriceChange } from '@bodega/shared';
import { Save } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Button, ErrorBox, PageHeader, ProductImage, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { cn, errorMessage, plain } from '../lib/format';
import { useCatalog } from '../lib/hooks';
import { useToast } from '../lib/toast';

/** Tabla para actualizar los precios de la semana: Tab/Enter pasa al siguiente casillero. */
export function PreciosPage() {
  const { products, categories, isPending, isError, error, refetch } = useCatalog();
  const [edits, setEdits] = useState<Record<number, { cost?: string; price?: string }>>({});
  const [filter, setFilter] = useState<'all' | 'WEIGHT' | 'UNIT'>('WEIGHT');
  const qc = useQueryClient();
  const toast = useToast();
  const tableRef = useRef<HTMLTableElement>(null);

  const rows = useMemo(() => products.filter((p) => p.saleType !== 'PACK' && (filter === 'all' || p.saleType === filter)), [products, filter]);
  const catName = new Map(categories.map((c) => [c.id, c.name]));

  const toCents = (v: string | undefined, fallback: number) => {
    if (v === undefined || v.trim() === '') return fallback;
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? Math.round(n * 100) : fallback;
  };

  const changes: PriceChange[] = rows.flatMap((p) => {
    const e = edits[p.id];
    if (!e) return [];
    const costCents = toCents(e.cost, p.costCents ?? 0);
    const priceCents = toCents(e.price, p.priceCents);
    if (costCents === (p.costCents ?? 0) && priceCents === p.priceCents) return [];
    return [{ id: p.id, costCents, priceCents }];
  });

  const save = useMutation({
    mutationFn: () => api.updatePrices(changes),
    onSuccess: (r) => { toast(`${r.updated} precios actualizados`, 'ok'); setEdits({}); void qc.invalidateQueries({ queryKey: ['catalog'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  function move(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const col = e.currentTarget.dataset.col;
    const row = Number(e.currentTarget.dataset.row);
    const next = e.key === 'ArrowUp' ? row - 1 : row + 1;
    tableRef.current?.querySelector<HTMLInputElement>(`input[data-col="${col}"][data-row="${next}"]`)?.focus();
  }

  if (isPending) return <Spinner />;
  if (isError) return <ErrorBox message={errorMessage(error)} onRetry={() => refetch()} />;

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader title="Precios rápidos" subtitle="Cambia costo y precio de varios productos a la vez. Enter baja, Tab avanza." actions={
        <>
          <div className="flex rounded-xl bg-stone-200 p-1">
            {([['WEIGHT', '⚖️ Por kilo'], ['UNIT', '📦 Por unidad'], ['all', 'Todo']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setFilter(k)} className={cn('rounded-lg px-3 py-2 font-bold', filter === k ? 'bg-white shadow' : 'text-stone-600')}>{l}</button>
            ))}
          </div>
          <Button variant="primary" size="lg" disabled={changes.length === 0 || save.isPending} onClick={() => save.mutate()}><Save size={18} /> Guardar {changes.length > 0 ? `(${changes.length})` : ''}</Button>
        </>
      } />
      <div className="scroll-thin min-h-0 flex-1 overflow-auto rounded-2xl border border-stone-200 bg-white">
        <table ref={tableRef} className="w-full text-left">
          <thead className="sticky top-0 z-10 bg-stone-50 text-sm text-stone-500">
            <tr><th className="p-3">Producto</th><th className="p-3">Categoría</th><th className="w-36 p-3">Costo (S/)</th><th className="w-36 p-3">Precio (S/)</th><th className="w-24 p-3 text-right">Margen</th></tr>
          </thead>
          <tbody>
            {rows.map((p, i) => {
              const e = edits[p.id] ?? {};
              const cost = toCents(e.cost, p.costCents ?? 0);
              const price = toCents(e.price, p.priceCents);
              const margin = marginPercent(cost, price);
              const dirty = e.cost !== undefined || e.price !== undefined;
              const bad = price <= cost;
              return (
                <tr key={p.id} className={cn('border-t border-stone-100', dirty && 'bg-amber-50/60')}>
                  <td className="p-2"><div className="flex items-center gap-3"><ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-10 w-10 rounded-lg" /><span className="font-bold">{p.name}</span><span className="text-xs text-stone-400">{p.saleType === 'WEIGHT' ? '/kg' : 'c/u'}</span></div></td>
                  <td className="p-2 text-sm text-stone-500">{catName.get(p.categoryId)}</td>
                  {(['cost', 'price'] as const).map((col) => (
                    <td key={col} className="p-2">
                      <input
                        data-col={col}
                        data-row={i}
                        inputMode="decimal"
                        onKeyDown={move}
                        onFocus={(ev) => ev.currentTarget.select()}
                        value={e[col] ?? plain(col === 'cost' ? (p.costCents ?? 0) : p.priceCents)}
                        onChange={(ev) => setEdits((s) => ({ ...s, [p.id]: { ...s[p.id], [col]: ev.target.value.replace(/[^\d.,]/g, '') } }))}
                        className={cn('tabular h-10 w-full rounded-lg border-2 px-2 text-right text-lg font-bold outline-none focus:border-brand-600', e[col] !== undefined ? 'border-amber-400 bg-white' : 'border-stone-200')}
                      />
                    </td>
                  ))}
                  <td className={cn('tabular p-2 text-right text-lg font-extrabold', bad ? 'text-red-600' : margin !== null && margin < 15 ? 'text-amber-600' : 'text-brand-700')}>{margin === null ? '—' : `${margin}%`}{bad && ' ⚠️'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
