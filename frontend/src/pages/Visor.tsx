import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ProductImage } from '../components/ui';
import { api } from '../lib/api';
import { subscribeDisplay, type DisplayState } from '../lib/customerDisplay';
import { formatSoles } from '../lib/format';

/** Pantalla para el cliente: se abre en otra ventana/monitor y se sincroniza sola con la caja. */
export function VisorPage() {
  const [state, setState] = useState<DisplayState>({ kind: 'idle', storeName: 'Mi Bodega' });
  const qr = useQuery({ queryKey: ['payment-qr'], queryFn: api.paymentQr, staleTime: 120_000 });
  const store = useQuery({ queryKey: ['settings'], queryFn: api.settings, staleTime: 300_000 });
  useEffect(() => subscribeDisplay(setState), []);
  const name = store.data?.storeName ?? state.storeName;

  return (
    <div className="flex h-full flex-col bg-gradient-to-br from-brand-700 to-brand-800 text-white">
      <header className="flex items-center justify-between px-10 py-5">
        <div className="flex items-center gap-3 text-3xl font-extrabold">
          <span className="text-4xl">🏪</span> {name}
        </div>
        <div className="text-brand-200">Gracias por preferirnos</div>
      </header>

      {state.kind === 'idle' && (
        <div className="grid flex-1 place-items-center text-center">
          <div>
            <div className="text-9xl">🛒</div>
            <p className="mt-6 text-5xl font-extrabold">¡Bienvenido!</p>
            <p className="mt-2 text-2xl text-brand-200">Enseguida te atendemos</p>
          </div>
        </div>
      )}

      {state.kind === 'cart' && (
        <div className="grid min-h-0 flex-1 grid-cols-[1fr_380px] gap-6 px-10 pb-8">
          <ul className="scroll-thin min-h-0 space-y-3 overflow-y-auto pr-2">
            {state.lines.map((l, i) => (
              <li key={i} className="flex items-center gap-4 rounded-3xl bg-white p-3 text-stone-900 shadow">
                <ProductImage imageUrl={l.imageUrl} icon={l.icon} name={l.name} className="h-20 w-20 rounded-2xl" />
                <div className="flex-1">
                  <div className="text-2xl font-bold">{l.name}</div>
                  <div className="text-lg text-stone-500">{l.detail}</div>
                </div>
                <div className="tabular text-3xl font-extrabold">{formatSoles(l.subtotalCents)}</div>
              </li>
            ))}
          </ul>
          <div className="flex flex-col justify-center rounded-3xl bg-white p-8 text-center text-stone-900 shadow-xl">
            <div className="text-2xl font-semibold text-stone-500">Total</div>
            <div className="tabular text-7xl font-extrabold text-brand-700">{formatSoles(state.totalCents)}</div>
          </div>
        </div>
      )}

      {state.kind === 'pay' && (
        <div className="grid flex-1 place-items-center px-10 pb-8">
          <div className="grid w-full max-w-5xl items-center gap-8 rounded-[2rem] bg-white p-10 text-stone-900 shadow-2xl md:grid-cols-2">
            <div className="text-center">
              <div className="text-3xl font-semibold text-stone-500">Total a pagar</div>
              <div className="tabular text-8xl font-extrabold text-brand-700">{formatSoles(state.totalCents)}</div>
              {state.method === 'CASH' && state.tenderedCents !== undefined && (
                <div className="mt-6 rounded-3xl bg-brand-100 p-4">
                  <div className="text-xl font-semibold text-brand-800">Tu vuelto</div>
                  <div className="tabular text-6xl font-extrabold text-brand-800">{formatSoles(state.changeCents ?? 0)}</div>
                </div>
              )}
              {state.method === 'CASH' && state.tenderedCents === undefined && <p className="mt-6 text-2xl text-stone-500">Pago en efectivo</p>}
              {state.method === 'FIADO' && <p className="mt-6 text-2xl text-stone-500">Se anota en tu cuenta</p>}
              {state.method === 'MIXED' && <p className="mt-6 text-2xl text-stone-500">Pago combinado</p>}
            </div>
            {(state.method === 'YAPE' || state.method === 'PLIN') && (
              <div className="text-center">
                <div className="mb-3 text-3xl font-extrabold" style={{ color: state.method === 'YAPE' ? '#742284' : '#00a6d6' }}>
                  Paga con {state.method === 'YAPE' ? 'Yape' : 'Plin'}
                </div>
                {(state.method === 'YAPE' ? qr.data?.yapeQrImage : qr.data?.plinQrImage) ? (
                  <img src={(state.method === 'YAPE' ? qr.data?.yapeQrImage : qr.data?.plinQrImage) ?? ''} alt="QR" className="mx-auto h-80 w-80 object-contain" />
                ) : (
                  <div className="mx-auto grid h-64 w-64 place-items-center rounded-3xl bg-stone-100 text-xl text-stone-400">QR no cargado</div>
                )}
                <div className="tabular mt-2 text-4xl font-extrabold">{state.method === 'YAPE' ? qr.data?.yapePhone : qr.data?.plinPhone}</div>
              </div>
            )}
          </div>
        </div>
      )}

      {state.kind === 'thanks' && (
        <div className="grid flex-1 place-items-center text-center">
          <div>
            <div className="text-9xl">😊</div>
            <p className="mt-6 text-6xl font-extrabold">¡Gracias por tu compra!</p>
            {state.changeCents > 0 && <p className="mt-4 text-3xl text-brand-100">Tu vuelto: <b>{formatSoles(state.changeCents)}</b></p>}
            <p className="mt-2 text-2xl text-brand-200">Vuelve pronto</p>
          </div>
        </div>
      )}
    </div>
  );
}
