import { X } from 'lucide-react';
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/format';

export function ProductImage({ imageUrl, icon, name, className = '' }: { imageUrl: string | null; icon: string | null; name: string; className?: string }) {
  if (imageUrl) {
    return <img src={imageUrl} alt={name} loading="lazy" draggable={false} className={cn('object-contain select-none', className)} />;
  }
  return (
    <div className={cn('grid place-items-center bg-stone-100 text-4xl select-none', className)} aria-label={name}>
      {icon ?? '📦'}
    </div>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'dark'; size?: 'sm' | 'md' | 'lg' };
export function Button({ variant = 'secondary', size = 'md', className, ...rest }: BtnProps) {
  const variants = {
    primary: 'bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800 shadow-sm',
    secondary: 'bg-white text-stone-800 border border-stone-300 hover:bg-stone-50 active:bg-stone-100',
    danger: 'bg-red-600 text-white hover:bg-red-700',
    ghost: 'text-stone-600 hover:bg-stone-200/70',
    dark: 'bg-stone-800 text-white hover:bg-stone-900',
  };
  const sizes = { sm: 'h-9 px-3 text-sm', md: 'h-11 px-4 text-base', lg: 'h-14 px-6 text-lg' };
  return (
    <button
      {...rest}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:opacity-40 select-none',
        variants[variant],
        sizes[size],
        className,
      )}
    />
  );
}

/** `wide` = ancho para formularios de dos columnas; `wide="xl"` = casi toda la pantalla (cobrar). */
export function Modal({ title, onClose, children, wide = false, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean | 'xl'; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-3 sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={cn('pop flex max-h-full w-full flex-col overflow-hidden rounded-3xl bg-white shadow-2xl', wide === 'xl' ? 'max-w-6xl' : wide ? 'max-w-4xl' : 'max-w-xl')} role="dialog" aria-modal="true">
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3">
          <h2 className="text-xl font-bold text-stone-800">{title}</h2>
          <button onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full text-stone-500 hover:bg-stone-100" aria-label="Cerrar">
            <X size={22} />
          </button>
        </div>
        <div className="scroll-thin overflow-y-auto p-5">{children}</div>
        {footer && <div className="border-t border-stone-200 bg-stone-50 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('rounded-2xl border border-stone-200 bg-white p-4 shadow-sm', className)}>{children}</div>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-stone-800">{title}</h1>
        {subtitle && <p className="mt-1 text-stone-500">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}

export function Spinner({ label = 'Cargando…' }: { label?: string }) {
  return (
    <div className="grid place-items-center gap-3 p-12 text-stone-500">
      <div className="h-9 w-9 animate-spin rounded-full border-4 border-stone-300 border-t-brand-600" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="m-4 rounded-2xl border border-red-200 bg-red-50 p-5 text-red-800">
      <p className="font-semibold">{message}</p>
      {onRetry && (
        <Button className="mt-3" onClick={onRetry}>
          Reintentar
        </Button>
      )}
    </div>
  );
}

export function Empty({ icon, title, hint }: { icon: string; title: string; hint?: string }) {
  return (
    <div className="grid place-items-center gap-1 p-10 text-center text-stone-500">
      <div className="text-5xl">{icon}</div>
      <p className="mt-2 text-lg font-semibold text-stone-700">{title}</p>
      {hint && <p className="text-sm">{hint}</p>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-stone-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-stone-400">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'h-11 w-full rounded-xl border border-stone-300 bg-white px-3 text-base outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200 disabled:bg-stone-100';

export function Toasts({ toasts }: { toasts: Array<{ id: number; text: string; kind: 'ok' | 'error' | 'info' }> }) {
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((t) => (
        <div key={t.id} className={cn('pop rounded-full px-5 py-3 text-base font-semibold text-white shadow-lg', t.kind === 'error' ? 'bg-red-600' : t.kind === 'ok' ? 'bg-brand-700' : 'bg-stone-800')}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
