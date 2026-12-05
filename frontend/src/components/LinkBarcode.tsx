import { searchProducts, type ApiProduct } from '@bodega/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { errorMessage } from '../lib/format';
import { beep } from '../lib/sound';
import { useToast } from '../lib/toast';
import { Empty, inputClass, Modal, ProductImage } from './ui';

/**
 * Guarda un código de barras real en un producto que ya existe (ej. los abarrotes de la demo,
 * que traen códigos inventados). Así no se duplica el producto: la primera vez se vincula
 * y desde ahí entra solo con el lector.
 */
export function LinkBarcode({
  code,
  products,
  onClose,
  onLinked,
}: {
  code: string;
  products: ApiProduct[];
  onClose: () => void;
  onLinked: (product: ApiProduct) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');

  // Lo que se pesa usa su PLU: no lleva código de barras de fábrica.
  const candidates = useMemo(() => {
    const pool = products.filter((p) => p.isActive && p.saleType !== 'WEIGHT');
    return q.trim() ? searchProducts(pool, q, 40) : [...pool].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [products, q]);

  const link = useMutation({
    mutationFn: (p: ApiProduct) => api.updateProduct(p.id, { barcode: code }),
    onSuccess: (saved) => {
      beep.success();
      toast(`✅ Listo: desde ahora ${saved.name} entra solo con el lector`, 'ok');
      for (const k of ['catalog', 'products-all']) void qc.invalidateQueries({ queryKey: [k] });
      onLinked(saved);
    },
    onError: (e) => {
      beep.error();
      toast(errorMessage(e), 'error');
    },
  });

  return (
    <Modal title="¿Qué producto es?" onClose={onClose}>
      <p className="text-lg">
        Escaneaste <b className="tabular">{code}</b>. Elige el producto y el código quedará guardado en él.
      </p>
      <input
        autoFocus
        className={`${inputClass} mt-3`}
        placeholder="🔎 Busca: leche, arroz, inca…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          // Enter con una búsqueda elige el primero de la lista.
          const first = candidates[0];
          if (e.key === 'Enter' && q.trim() && first && !link.isPending) link.mutate(first);
        }}
      />
      {candidates.length === 0 ? (
        <Empty icon="🔎" title="No encontré ese producto" hint="Si es nuevo, cierra esto y elige “Registrar nuevo”." />
      ) : (
        <ul className="mt-3 space-y-1.5">
          {candidates.map((p) => (
            <li key={p.id}>
              <button
                disabled={link.isPending}
                onClick={() => link.mutate(p)}
                className="flex w-full items-center gap-3 rounded-xl border border-stone-200 p-2 text-left transition hover:border-brand-500 hover:bg-brand-50 disabled:opacity-50"
              >
                <ProductImage imageUrl={p.imageUrl} icon={p.icon} name={p.name} className="h-12 w-12 shrink-0 rounded-lg bg-stone-50" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{p.name}</span>
                  <span className="block text-xs text-stone-500">
                    {p.barcode ? (
                      <>
                        Código actual <span className="tabular">{p.barcode}</span> · se reemplaza
                      </>
                    ) : (
                      'Sin código'
                    )}
                  </span>
                </span>
                <Link2 size={18} className="shrink-0 text-stone-400" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
