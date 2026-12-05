/** Comunicación entre la pantalla del cajero y el visor del cliente (otra pestaña/monitor). */
export interface DisplayLine {
  name: string;
  imageUrl: string | null;
  icon: string | null;
  detail: string;
  subtotalCents: number;
}

export type DisplayState =
  | { kind: 'idle'; storeName: string }
  | { kind: 'cart'; storeName: string; lines: DisplayLine[]; totalCents: number }
  | { kind: 'pay'; storeName: string; totalCents: number; method: 'CASH' | 'YAPE' | 'PLIN' | 'FIADO' | 'MIXED'; tenderedCents?: number; changeCents?: number }
  | { kind: 'thanks'; storeName: string; totalCents: number; changeCents: number };

const CHANNEL = 'bodega-visor';

export function publishDisplay(state: DisplayState): void {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage(state);
    channel.close();
    localStorage.setItem('bodega.display', JSON.stringify(state));
  } catch {
    /* sin visor: no pasa nada */
  }
}

export function subscribeDisplay(fn: (state: DisplayState) => void): () => void {
  try {
    const raw = localStorage.getItem('bodega.display');
    if (raw) fn(JSON.parse(raw) as DisplayState);
  } catch {
    /* ignorar */
  }
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<DisplayState>) => fn(event.data);
  return () => channel.close();
}
