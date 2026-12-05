import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Toasts } from '../components/ui';

type Kind = 'ok' | 'error' | 'info';
const ToastContext = createContext<(text: string, kind?: Kind) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Array<{ id: number; text: string; kind: Kind }>>([]);
  const push = useCallback((text: string, kind: Kind = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 5000 : 2600);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <Toasts toasts={toasts} />
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext);
