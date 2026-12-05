import type { ApiSale, ApiSettings } from '@bodega/shared';
import { create } from 'zustand';
import { dateLabel, formatSoles, qtyLabel, timeLabel } from '../lib/format';

interface TicketState {
  sale: ApiSale | null;
  settings: ApiSettings | null;
  show: (sale: ApiSale, settings: ApiSettings) => void;
}
export const useTicket = create<TicketState>((set) => ({ sale: null, settings: null, show: (sale, settings) => set({ sale, settings }) }));

/** Manda el ticket a la impresora (térmica de 58/80 mm o cualquiera). */
export function printTicket(sale: ApiSale, settings: ApiSettings): void {
  useTicket.getState().show(sale, settings);
  setTimeout(() => window.print(), 150);
}

const METHOD: Record<string, string> = { CASH: 'Efectivo', YAPE: 'Yape', PLIN: 'Plin', FIADO: 'Fiado' };

/** Vive fuera de pantalla; solo se ve al imprimir (ver #print-area en index.css). */
export function TicketPrinter() {
  const { sale, settings } = useTicket();
  if (!sale || !settings) return null;
  const width = settings.ticketWidthMm === 58 ? '54mm' : '76mm';
  const row = 'flex justify-between gap-2';
  return (
    <div id="print-area" style={{ width, padding: '3mm', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '11px', lineHeight: 1.35 }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: '15px', fontWeight: 800 }}>{settings.storeName}</div>
        {settings.address && <div>{settings.address}</div>}
        {settings.phone && <div>Tel. {settings.phone}</div>}
        {settings.ruc && <div>RUC {settings.ruc}</div>}
      </div>
      <div style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />
      <div className={row}>
        <span>Ticket N° {String(sale.ticketNumber ?? sale.id).padStart(6, '0')}</span>
        <span>
          {dateLabel(sale.completedAt ?? sale.createdAt)} {timeLabel(sale.completedAt ?? sale.createdAt)}
        </span>
      </div>
      {sale.cashier && <div>Atendió: {sale.cashier}</div>}
      {sale.customer && <div>Cliente: {sale.customer.name}</div>}
      <div style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />
      {sale.items.map((i) => (
        <div key={i.id} style={{ marginBottom: 2 }}>
          <div>{i.name}</div>
          <div className={row}>
            <span>
              {qtyLabel(i.quantityMilli, i.saleType)} × {formatSoles(i.unitPriceCents)}
            </span>
            <span>{formatSoles(i.subtotalCents)}</span>
          </div>
        </div>
      ))}
      <div style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />
      {sale.roundingCents !== 0 && (
        <>
          <div className={row}>
            <span>Subtotal</span>
            <span>{formatSoles(sale.subtotalCents)}</span>
          </div>
          <div className={row}>
            <span>Redondeo</span>
            <span>{formatSoles(sale.roundingCents)}</span>
          </div>
        </>
      )}
      <div className={row} style={{ fontSize: '15px', fontWeight: 800 }}>
        <span>TOTAL</span>
        <span>{formatSoles(sale.totalCents)}</span>
      </div>
      {sale.payments.map((p) => (
        <div key={p.id}>
          <div className={row}>
            <span>{METHOD[p.method]}</span>
            <span>{formatSoles(p.amountCents)}</span>
          </div>
          {p.method === 'CASH' && p.tenderedCents !== null && (
            <div className={row}>
              <span>Recibido / Vuelto</span>
              <span>
                {formatSoles(p.tenderedCents)} / {formatSoles(p.changeCents ?? 0)}
              </span>
            </div>
          )}
        </div>
      ))}
      <div style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />
      <div style={{ textAlign: 'center' }}>{settings.ticketFooter ?? '¡Gracias por su compra!'}</div>
      <div style={{ textAlign: 'center', fontSize: '9px', marginTop: 3 }}>Ticket interno · no es comprobante de pago electrónico</div>
    </div>
  );
}
