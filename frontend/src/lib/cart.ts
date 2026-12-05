import { applyRounding, lineSubtotalCents, type ApiProduct, type ApiSale, type ApiSettings, type CaptureMethod, type CartLineInput, type SaleType } from '@bodega/shared';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface CartLine {
  key: string;
  productId: number;
  quantityMilli: number;
  /** Solo en ventas por monto: lo que pidió pagar el cliente. */
  amountCents?: number;
  captureMethod: CaptureMethod;
}

/** Una venta abierta: cada cliente que se está atendiendo tiene la suya. */
export interface CartTab {
  id: string;
  /** "Cliente 1", "Cliente 2"… */
  number: number;
  lines: CartLine[];
  customerId: number | null;
  /** Venta en espera o pedido que se está retomando. */
  resumeSaleId: number | null;
  resumeLabel: string | null;
  lastAddedKey: string | null;
}

/** Cuántos clientes se pueden atender a la vez en una caja. */
export const MAX_TABS = 6;

interface CartState {
  tabs: CartTab[];
  activeId: string;
  addUnits: (product: ApiProduct, units: number, method: CaptureMethod) => void;
  addWeight: (product: ApiProduct, quantityMilli: number, method: CaptureMethod) => void;
  addAmount: (product: ApiProduct, amountCents: number, method: CaptureMethod) => void;
  setUnits: (key: string, units: number) => void;
  remove: (key: string) => void;
  setCustomer: (id: number | null) => void;
  /** Atender a otro cliente: abre una venta nueva sin perder la actual. false si ya hay demasiadas. */
  newTab: () => boolean;
  switchTo: (id: string) => void;
  /** Cierra una venta (cobrada, en espera o descartada). Queda activa la de quien espera desde antes. */
  closeTab: (id: string) => void;
  /** Retoma una venta en espera o un pedido sin pisar la venta en curso. false si ya hay demasiadas. */
  load: (sale: ApiSale) => boolean;
}

let counter = 0;
const newKey = () => `l${Date.now().toString(36)}${(counter++).toString(36)}`;

function blankTab(number: number): CartTab {
  return { id: `t${Date.now().toString(36)}${(counter++).toString(36)}`, number, lines: [], customerId: null, resumeSaleId: null, resumeLabel: null, lastAddedKey: null };
}

export const isEmptyTab = (t: CartTab) => t.lines.length === 0 && t.resumeSaleId === null;

/** El número libre más bajo: así se ve "Cliente 1, 2, 3" y no "Cliente 14". */
function nextNumber(tabs: CartTab[]): number {
  const used = new Set(tabs.map((t) => t.number));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

export function activeTab(s: Pick<CartState, 'tabs' | 'activeId'>): CartTab {
  return s.tabs.find((t) => t.id === s.activeId) ?? s.tabs[0]!;
}

function saleToTab(sale: ApiSale): Pick<CartTab, 'lines' | 'customerId' | 'resumeSaleId' | 'resumeLabel' | 'lastAddedKey'> {
  return {
    lines: sale.items.map((i) => ({
      key: newKey(),
      productId: i.productId,
      quantityMilli: i.quantityMilli,
      amountCents: i.captureMethod === 'BY_AMOUNT' ? i.subtotalCents : undefined,
      captureMethod: i.captureMethod,
    })),
    customerId: sale.customer?.id ?? null,
    resumeSaleId: sale.id,
    resumeLabel: sale.label,
    lastAddedKey: null,
  };
}

const first = blankTab(1);

export const useCart = create<CartState>()(
  persist(
    (set, get) => {
      /** Cambia solo la venta activa. */
      const updateActive = (fn: (t: CartTab) => Partial<CartTab>) =>
        set((s) => {
          const active = activeTab(s);
          return { tabs: s.tabs.map((t) => (t.id === active.id ? { ...t, ...fn(t) } : t)) };
        });

      return {
        tabs: [first],
        activeId: first.id,

        addUnits(product, units, method) {
          updateActive((t) => {
            const existing = t.lines.find((l) => l.productId === product.id && l.amountCents === undefined);
            if (existing) {
              return {
                lines: t.lines.map((l) => (l.key === existing.key ? { ...l, quantityMilli: l.quantityMilli + units * 1000 } : l)),
                lastAddedKey: existing.key,
              };
            }
            const key = newKey();
            return { lines: [...t.lines, { key, productId: product.id, quantityMilli: units * 1000, captureMethod: method }], lastAddedKey: key };
          });
        },

        // Cada pesada es su propia línea: así se puede quitar una bolsa sin tocar las otras.
        addWeight(product, quantityMilli, method) {
          const key = newKey();
          updateActive((t) => ({ lines: [...t.lines, { key, productId: product.id, quantityMilli, captureMethod: method }], lastAddedKey: key }));
        },

        addAmount(product, amountCents, method) {
          const key = newKey();
          updateActive((t) => ({ lines: [...t.lines, { key, productId: product.id, quantityMilli: 0, amountCents, captureMethod: method }], lastAddedKey: key }));
        },

        setUnits(key, units) {
          updateActive((t) => ({
            lines: units <= 0 ? t.lines.filter((l) => l.key !== key) : t.lines.map((l) => (l.key === key ? { ...l, quantityMilli: units * 1000 } : l)),
          }));
        },

        remove: (key) => updateActive((t) => ({ lines: t.lines.filter((l) => l.key !== key) })),
        setCustomer: (id) => updateActive(() => ({ customerId: id })),

        newTab() {
          const s = get();
          if (isEmptyTab(activeTab(s))) return true;
          const empty = s.tabs.find(isEmptyTab);
          if (empty) {
            set({ activeId: empty.id });
            return true;
          }
          if (s.tabs.length >= MAX_TABS) return false;
          const tab = blankTab(nextNumber(s.tabs));
          set({ tabs: [...s.tabs, tab], activeId: tab.id });
          return true;
        },

        switchTo: (id) => set((s) => (s.tabs.some((t) => t.id === id) ? { activeId: id } : {})),

        closeTab(id) {
          set((s) => {
            const rest = s.tabs.filter((t) => t.id !== id);
            if (rest.length === 0) {
              const fresh = blankTab(1);
              return { tabs: [fresh], activeId: fresh.id };
            }
            if (s.activeId !== id) return { tabs: rest };
            // Sigue con quien espera desde antes (las pestañas están en orden de llegada).
            const next = rest.find((t) => !isEmptyTab(t)) ?? rest[0]!;
            return { tabs: rest, activeId: next.id };
          });
        },

        load(sale) {
          const s = get();
          const open = s.tabs.find((t) => t.resumeSaleId === sale.id);
          if (open) {
            set({ activeId: open.id });
            return true;
          }
          const target = isEmptyTab(activeTab(s)) ? activeTab(s) : s.tabs.find(isEmptyTab);
          if (target) {
            set({ tabs: s.tabs.map((t) => (t.id === target.id ? { ...t, ...saleToTab(sale) } : t)), activeId: target.id });
            return true;
          }
          if (s.tabs.length >= MAX_TABS) return false;
          const tab = { ...blankTab(nextNumber(s.tabs)), ...saleToTab(sale) };
          set({ tabs: [...s.tabs, tab], activeId: tab.id });
          return true;
        },
      };
    },
    {
      name: 'bodega.cart',
      storage: createJSONStorage(() => sessionStorage),
      version: 1,
      partialize: (s) => ({ tabs: s.tabs, activeId: s.activeId }),
      // Versión 0: un solo carrito. Se convierte en la primera pestaña para no perder la venta en curso.
      migrate: (persisted, version) => {
        if (version === 0 && persisted && typeof persisted === 'object' && !('tabs' in persisted)) {
          const old = persisted as Partial<Pick<CartTab, 'lines' | 'customerId' | 'resumeSaleId' | 'resumeLabel'>>;
          const tab: CartTab = {
            ...blankTab(1),
            lines: old.lines ?? [],
            customerId: old.customerId ?? null,
            resumeSaleId: old.resumeSaleId ?? null,
            resumeLabel: old.resumeLabel ?? null,
          };
          return { tabs: [tab], activeId: tab.id };
        }
        return persisted as Pick<CartState, 'tabs' | 'activeId'>;
      },
    },
  ),
);

/** La venta del cliente que se está atendiendo ahora, con todas las acciones. */
export function useActiveCart() {
  const store = useCart();
  return { ...store, ...activeTab(store) };
}

/** Nombre de la pestaña: el del pedido o venta retomada, o "Cliente N". */
export function tabLabel(t: CartTab): string {
  return t.resumeLabel ?? (t.resumeSaleId ? `Venta #${t.resumeSaleId}` : `Cliente ${t.number}`);
}

export interface CartViewLine extends CartLine {
  product: ApiProduct;
  /** Cantidad efectiva (en ventas por monto se calcula con el precio vigente). */
  effectiveMilli: number;
  subtotalCents: number;
}

/** Calcula cada línea con el precio vigente del catálogo (igual que lo hará el servidor). */
export function viewLines(lines: CartLine[], products: Map<number, ApiProduct>): CartViewLine[] {
  const out: CartViewLine[] = [];
  for (const line of lines) {
    const product = products.get(line.productId);
    if (!product) continue;
    let effectiveMilli = line.quantityMilli;
    let subtotalCents: number;
    if (line.amountCents !== undefined) {
      if (product.saleType === 'WEIGHT') {
        effectiveMilli = product.priceCents > 0 ? Math.round((line.amountCents * 1000) / product.priceCents) : 0;
        subtotalCents = line.amountCents;
      } else {
        const units = product.priceCents > 0 ? Math.floor(line.amountCents / product.priceCents) : 0;
        effectiveMilli = units * 1000;
        subtotalCents = units * product.priceCents;
      }
    } else {
      subtotalCents = lineSubtotalCents(line.quantityMilli, product.priceCents);
    }
    out.push({ ...line, product, effectiveMilli, subtotalCents });
  }
  return out;
}

export function cartTotals(lines: CartViewLine[], settings: ApiSettings | undefined) {
  const subtotalCents = lines.reduce((sum, l) => sum + l.subtotalCents, 0);
  if (!settings?.roundingEnabled) return { subtotalCents, totalCents: subtotalCents, roundingCents: 0 };
  const r = applyRounding(subtotalCents, settings.roundingStepCents || 10, settings.roundingMode);
  return { subtotalCents, totalCents: r.totalCents, roundingCents: r.adjustmentCents };
}

export function toInputs(lines: CartViewLine[]): CartLineInput[] {
  return lines.map((l) => ({
    productId: l.productId,
    quantityMilli: l.effectiveMilli,
    ...(l.amountCents !== undefined && { amountCents: l.amountCents }),
    captureMethod: l.captureMethod,
  }));
}

export type { SaleType };
