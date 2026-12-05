/**
 * Cierre por inactividad de la sesión de la dueña.
 *
 * En la PC del mostrador, si la dueña entra y se va, el cajero quedaría con sus permisos
 * (anular ventas, ver ganancias, crear usuarios). Por eso, tras 30 minutos sin tocar la
 * pantalla, la sesión de la dueña se cierra sola. El servidor aplica el mismo límite
 * cuando la pestaña queda cerrada (ver backend/src/lib/auth.ts).
 *
 * Solo cuenta como actividad lo que hace una persona (clic, tecla, toque), no las
 * consultas automáticas que la app hace en segundo plano.
 */
import { useEffect, useRef } from 'react';

export const OWNER_IDLE_MS = 30 * 60 * 1000;
const KEY = 'bodega.lastActivity';
const REASON_KEY = 'bodega.logoutReason';
const WRITE_EVERY_MS = 15 * 1000;

let lastWrite = 0;

/** Marca "alguien usó la pantalla ahora" (compartido entre pestañas por localStorage). */
export function markActivity(force = false): void {
  const now = Date.now();
  if (!force && now - lastWrite < WRITE_EVERY_MS) return;
  lastWrite = now;
  try {
    localStorage.setItem(KEY, String(now));
  } catch {
    /* modo privado sin almacenamiento: no pasa nada */
  }
}

function idleForMs(): number {
  const stored = Number(localStorage.getItem(KEY));
  return stored ? Date.now() - stored : 0;
}

/** Cierra la sesión (llamando a onIdle) tras `limitMs` sin actividad. Solo si `enabled`. */
export function useIdleLogout(enabled: boolean, onIdle: () => void, limitMs = OWNER_IDLE_MS): void {
  const onIdleRef = useRef(onIdle);
  onIdleRef.current = onIdle;

  useEffect(() => {
    if (!enabled) return;
    // Al abrir la app: si la última actividad es de hace mucho (pestaña cerrada), se cierra ya.
    if (!localStorage.getItem(KEY)) markActivity(true);
    const check = () => {
      if (idleForMs() > limitMs) onIdleRef.current();
    };
    check();
    const onUse = () => markActivity();
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const ev of events) window.addEventListener(ev, onUse, { passive: true });
    const timer = window.setInterval(check, 30 * 1000);
    document.addEventListener('visibilitychange', check);
    return () => {
      for (const ev of events) window.removeEventListener(ev, onUse);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [enabled, limitMs]);
}

/** Motivo del último cierre de sesión, para explicarlo en la pantalla de ingreso (se lee una sola vez). */
export function setLogoutReason(reason: 'idle'): void {
  sessionStorage.setItem(REASON_KEY, reason);
}
export function takeLogoutReason(): 'idle' | null {
  const reason = sessionStorage.getItem(REASON_KEY);
  sessionStorage.removeItem(REASON_KEY);
  return reason === 'idle' ? 'idle' : null;
}
