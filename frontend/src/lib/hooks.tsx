import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiProduct, CatalogResponse } from '@bodega/shared';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { api } from './api';
import { setBeepEnabled } from './sound';

export function useCatalog() {
  const query = useQuery({ queryKey: ['catalog'], queryFn: api.catalog, staleTime: 60_000 });
  const data: CatalogResponse | undefined = query.data;
  const byId = useMemo(() => new Map<number, ApiProduct>((data?.products ?? []).map((p) => [p.id, p])), [data]);
  useEffect(() => {
    if (data) setBeepEnabled(data.settings.beepEnabled);
  }, [data]);
  return { ...query, data, products: data?.products ?? [], categories: data?.categories ?? [], settings: data?.settings, byId };
}

export function useInvalidateCatalog() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['catalog'] });
}

export function useCashQuery() {
  return useQuery({ queryKey: ['cash'], queryFn: api.cash, refetchInterval: 30_000 });
}

/** Un respaldo de hace más de esto se considera atrasado (debería haber uno cada día). */
const BACKUP_LATE_MS = 36 * 60 * 60 * 1000;

/**
 * Estado del respaldo diario, en palabras para la dueña.
 * 'off' = este equipo no tiene respaldos automáticos (desarrollo); 'warn' = hay que revisar.
 */
export function useBackupHealth(enabled: boolean) {
  const query = useQuery({ queryKey: ['backup-status'], queryFn: api.backupStatus, enabled, refetchInterval: 10 * 60_000, retry: false });
  const status = query.data;
  let level: 'ok' | 'warn' | 'off' | 'loading' = 'loading';
  let problem: string | null = null;
  if (status) {
    const last = status.last;
    if (!status.configured) level = 'off';
    else if (!last) [level, problem] = ['warn', 'Todavía no se ha hecho ningún respaldo.'];
    else if (!last.ok) [level, problem] = ['warn', 'El último respaldo no se completó.'];
    else if (Date.now() - Date.parse(last.at) > BACKUP_LATE_MS) [level, problem] = ['warn', 'El último respaldo es de hace más de un día.'];
    else level = 'ok';
  }
  return { ...query, status, level, problem };
}

/** Avisos pendientes para la barra lateral: pedidos por armar y mensajes nuevos de WhatsApp. */
export function useBadges() {
  const messages = useQuery({ queryKey: ['wa-messages'], queryFn: api.waMessages, refetchInterval: 10_000 });
  const orders = useQuery({ queryKey: ['orders'], queryFn: api.orders, refetchInterval: 20_000 });
  const paused = useQuery({ queryKey: ['paused'], queryFn: api.pausedSales, refetchInterval: 20_000 });
  return {
    newMessages: messages.data?.filter((m) => m.status === 'NEW').length ?? 0,
    orders: orders.data?.length ?? 0,
    paused: paused.data?.length ?? 0,
  };
}

import type { ApiUser } from '@bodega/shared';

interface AuthValue {
  user: ApiUser;
  logout: () => Promise<void>;
}
const AuthContext = createContext<AuthValue | null>(null);
export const AuthProvider = ({ value, children }: { value: AuthValue; children: ReactNode }) => (
  <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
);
export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth fuera de AuthProvider');
  return v;
}

/** Atajos de teclado globales: F2 cobrar, F4 pausar, etc. */
export function useHotkey(key: string, handler: (e: KeyboardEvent) => void, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const fn = (e: KeyboardEvent) => {
      if (e.key === key) handler(e);
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [key, handler, enabled]);
}
