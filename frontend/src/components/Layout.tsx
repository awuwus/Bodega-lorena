import { BarChart3, Banknote, BookUser, LogOut, MessageCircle, MonitorSmartphone, Package, Settings, ShoppingBasket, Tags } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { useAuth, useBackupHealth, useBadges, useCashQuery } from '../lib/hooks';
import { cn } from '../lib/format';
import { useEffect, useRef } from 'react';
import { beep } from '../lib/sound';
import { TicketPrinter } from './Ticket';
import { useScale } from '../lib/scale';

interface Item {
  to: string;
  label: string;
  icon: typeof ShoppingBasket;
  owner?: boolean;
  badge?: 'orders' | 'messages';
}

const ITEMS: Item[] = [
  { to: '/pos', label: 'Vender', icon: ShoppingBasket },
  { to: '/pedidos', label: 'Pedidos', icon: MessageCircle, badge: 'messages' },
  { to: '/inventario', label: 'Inventario', icon: Package },
  { to: '/caja', label: 'Caja', icon: Banknote },
  { to: '/fiados', label: 'Fiados', icon: BookUser },
  { to: '/dashboard', label: 'Ventas', icon: BarChart3, owner: true },
  { to: '/precios-rapidos', label: 'Precios', icon: Tags, owner: true },
  { to: '/ajustes', label: 'Ajustes', icon: Settings },
];

export function Layout() {
  const { user, logout } = useAuth();
  const badges = useBadges();
  const cash = useCashQuery();
  const open = cash.data?.session?.status === 'OPEN';
  const backup = useBackupHealth(user.role === 'OWNER');

  // Si la balanza ya se autorizó antes en este navegador, se conecta sola al abrir.
  useEffect(() => {
    void useScale.getState().autoConnect();
  }, []);

  // Suena una vez cuando llega un mensaje nuevo de WhatsApp.
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (seen.current !== null && badges.newMessages > seen.current) beep.message();
    seen.current = badges.newMessages;
  }, [badges.newMessages]);

  return (
    <div className="flex h-full">
      <nav className="flex w-[84px] shrink-0 flex-col items-center gap-1 bg-brand-800 py-3 text-brand-100">
        <div className="mb-2 grid h-12 w-12 place-items-center rounded-2xl bg-white/15 text-2xl" title="Bodega">
          🏪
        </div>
        {ITEMS.filter((i) => !i.owner || user.role === 'OWNER').map((item) => {
          const count = item.badge === 'messages' ? badges.newMessages : 0;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                cn('relative flex w-[72px] flex-col items-center gap-1 rounded-2xl py-2.5 text-xs font-semibold transition-colors', isActive ? 'bg-white text-brand-800 shadow' : 'hover:bg-white/10')
              }
            >
              <item.icon size={26} strokeWidth={2.2} />
              {item.label}
              {count > 0 && <span className="absolute right-1.5 top-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1 text-[11px] font-bold text-white">{count}</span>}
              {item.to === '/caja' && !open && !cash.isPending && <span className="absolute right-2 top-2 h-3 w-3 rounded-full bg-amber-400 ring-2 ring-brand-800" title="Caja cerrada" />}
              {item.to === '/ajustes' && backup.level === 'warn' && <span className="absolute right-2 top-2 h-3 w-3 rounded-full bg-red-500 ring-2 ring-brand-800" title="Revisar respaldos" />}
            </NavLink>
          );
        })}
        <div className="mt-auto flex flex-col items-center gap-1">
          <a
            href="/visor-cliente"
            target="_blank"
            rel="noreferrer"
            className="flex w-[72px] flex-col items-center gap-1 rounded-2xl py-2 text-[11px] font-semibold hover:bg-white/10"
            title="Abrir la pantalla para el cliente"
          >
            <MonitorSmartphone size={22} />
            Visor
          </a>
          <button onClick={logout} className="flex w-[72px] flex-col items-center gap-1 rounded-2xl py-2 text-[11px] font-semibold hover:bg-white/10" title={`Salir (${user.name})`}>
            <LogOut size={22} />
            Salir
          </button>
          <div className="mt-1 max-w-[76px] truncate text-center text-[11px] text-brand-200">{user.name}</div>
        </div>
      </nav>
      <main className="min-w-0 flex-1 overflow-hidden">
        <Outlet />
      </main>
      <TicketPrinter />
    </div>
  );
}
