/** Pitidos con Web Audio: no hace falta ningún archivo de sonido. */
let ctx: AudioContext | null = null;
let enabled = true;

export function setBeepEnabled(value: boolean): void {
  enabled = value;
}

function tone(freq: number, start: number, duration: number, volume = 0.12, type: OscillatorType = 'sine'): void {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, ctx.currentTime + start);
  gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(ctx.currentTime + start);
  osc.stop(ctx.currentTime + start + duration + 0.02);
}

function ready(): boolean {
  if (!enabled) return false;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return true;
  } catch {
    return false;
  }
}

export const beep = {
  /** Producto agregado. */
  add() {
    if (ready()) tone(880, 0, 0.08);
  },
  /** Peso estabilizado y agregado solo. */
  weight() {
    if (ready()) {
      tone(660, 0, 0.08);
      tone(990, 0.09, 0.12);
    }
  },
  /** Venta cobrada. */
  success() {
    if (ready()) {
      tone(660, 0, 0.1);
      tone(880, 0.1, 0.1);
      tone(1320, 0.2, 0.18);
    }
  },
  /** Código no encontrado o error. */
  error() {
    if (ready()) {
      tone(220, 0, 0.18, 0.14, 'square');
      tone(180, 0.2, 0.22, 0.14, 'square');
    }
  },
  /** Mensaje nuevo de WhatsApp. */
  message() {
    if (ready()) {
      tone(1040, 0, 0.07);
      tone(1240, 0.09, 0.1);
    }
  },
};
