/**
 * Balanza: dos orígenes.
 *  - "serial": balanza conectada por USB/serie con Web Serial (Chrome / Edge). La balanza
 *    envía el peso sin parar; cada línea actualiza el número en pantalla al instante.
 *  - "sim": simulador en pantalla (sin balanza).
 * El resto de la app lee `weightKg` (ya con la tara aplicada) y `stableSince`.
 */
import { parseScaleLine, StabilityTracker } from '@bodega/shared';
import { create } from 'zustand';

type Source = 'sim' | 'serial';

interface ScaleState {
  source: Source;
  /** Peso neto en kg (lectura − tara). */
  weightKg: number;
  /** Desde cuándo el peso está quieto (ms), o null si se está moviendo. */
  stableSince: number | null;
  /** Última línea cruda que mandó la balanza (para revisar el formato en Ajustes). */
  lastLine: string | null;
  lastReadingAt: number | null;
  tareKg: number;
  error: string | null;
  baudRate: number;
  serialSupported: boolean;
  setSim: (kg: number) => void;
  setBaud: (baud: number) => void;
  /** Pone en cero lo que haya ahora sobre la balanza. */
  zero: () => void;
  clearTare: () => void;
  connect: () => Promise<void>;
  /** Reconecta sola una balanza ya autorizada antes (sin preguntar). */
  autoConnect: () => Promise<void>;
  disconnect: () => Promise<void>;
}

let port: SerialPort | null = null;
let reader: ReadableStreamDefaultReader<string> | null = null;
let keepReading = false;
let rawKg = 0;
const tracker = new StabilityTracker(0.005);

const savedBaud = Number(localStorage.getItem('bodega.scale.baud')) || 9600;
const savedTare = Number(localStorage.getItem('bodega.scale.tare')) || 0;
const serialSupported = typeof navigator !== 'undefined' && 'serial' in navigator;

const net = (raw: number, tare: number) => Math.max(0, Math.round((raw - tare) * 1000) / 1000);

export const useScale = create<ScaleState>((set, get) => {
  function reading(kg: number, flag: 'stable' | 'unstable' | null, line: string | null) {
    rawKg = kg;
    const now = Date.now();
    const weightKg = net(kg, get().tareKg);
    const stableSince = tracker.push(weightKg, now, flag);
    const s = get();
    if (s.weightKg !== weightKg || s.stableSince !== stableSince || line !== null) {
      set({ weightKg, stableSince, lastReadingAt: now, ...(line !== null && { lastLine: line }) });
    }
  }

  async function open(p: SerialPort) {
    port = p;
    await p.open({ baudRate: get().baudRate });
    tracker.reset();
    set({ source: 'serial', error: null, weightKg: 0, stableSince: null });
    keepReading = true;
    const decoder = new TextDecoderStream();
    void p.readable!.pipeTo(decoder.writable as unknown as WritableStream<Uint8Array>).catch(() => undefined);
    reader = decoder.readable.getReader();
    let buffer = '';
    void (async () => {
      try {
        while (keepReading && reader) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split(/[\r\n]+/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const parsed = parseScaleLine(line);
            if (parsed) reading(parsed.kg, parsed.flag, line.trim());
          }
          if (buffer.length > 200) buffer = '';
        }
      } catch {
        /* se desconectó */
      }
      if (keepReading) {
        keepReading = false;
        port = null;
        tracker.reset();
        set({ source: 'sim', weightKg: 0, stableSince: null, error: 'Se desconectó la balanza. Vuelve a enchufarla: se reconecta sola.' });
      }
    })();
  }

  // Si se vuelve a enchufar una balanza ya autorizada, se conecta sola.
  if (serialSupported) {
    navigator.serial.addEventListener('connect', () => void get().autoConnect());
  }

  return {
    source: 'sim',
    weightKg: 0,
    stableSince: null,
    lastLine: null,
    lastReadingAt: null,
    tareKg: savedTare,
    error: null,
    baudRate: savedBaud,
    serialSupported,

    setSim(kg) {
      if (get().source !== 'sim') return;
      reading(Math.max(0, Math.round(kg * 1000) / 1000) + get().tareKg, null, null);
    },

    setBaud(baud) {
      localStorage.setItem('bodega.scale.baud', String(baud));
      set({ baudRate: baud });
    },

    zero() {
      const tare = Math.round(rawKg * 1000) / 1000;
      localStorage.setItem('bodega.scale.tare', String(tare));
      set({ tareKg: tare });
      reading(rawKg, null, null);
    },

    clearTare() {
      localStorage.removeItem('bodega.scale.tare');
      set({ tareKg: 0 });
      reading(rawKg, null, null);
    },

    async connect() {
      if (!serialSupported) {
        set({ error: 'Este navegador no puede conectar balanzas. Usa Chrome o Edge.' });
        return;
      }
      try {
        await open(await navigator.serial.requestPort());
      } catch (e) {
        const cancelled = e instanceof Error && e.name === 'NotFoundError';
        set({ source: 'sim', error: cancelled ? null : 'No se pudo abrir la balanza. Revisa el cable y la velocidad (baudios).' });
      }
    },

    async autoConnect() {
      if (!serialSupported || port) return;
      try {
        const [known] = await navigator.serial.getPorts();
        if (known) await open(known);
      } catch {
        /* sigue con el simulador */
      }
    },

    async disconnect() {
      keepReading = false;
      try {
        await reader?.cancel();
        await port?.close();
      } catch {
        /* ya estaba cerrado */
      }
      reader = null;
      port = null;
      tracker.reset();
      set({ source: 'sim', weightKg: 0, stableSince: null, error: null });
    },
  };
});
