import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { api, ApiFail, setUnauthorizedHandler } from './lib/api';
import { AuthProvider } from './lib/hooks';
import { markActivity, setLogoutReason, useIdleLogout } from './lib/idle';
import { CajaPage } from './pages/Caja';
import { DashboardPage } from './pages/Dashboard';
import { FiadosPage } from './pages/Fiados';
import { InventarioPage } from './pages/Inventario';
import { LoginPage } from './pages/Login';
import { PedidosPage } from './pages/Pedidos';
import { PosPage } from './pages/Pos';
import { PreciosPage } from './pages/Precios';
import { AjustesPage } from './pages/Ajustes';
import { VisorPage } from './pages/Visor';

export function App() {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return (await api.me()).user;
      } catch (e) {
        if (e instanceof ApiFail && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: Infinity,
    retry: false,
  });

  useEffect(() => {
    setUnauthorizedHandler(() => qc.setQueryData(['me'], null));
  }, [qc]);

  const logout = async () => {
    await api.logout().catch(() => undefined);
    qc.clear();
    qc.setQueryData(['me'], null);
  };
  // La sesión de la dueña se cierra sola tras 30 min sin uso (la PC del mostrador es compartida).
  useIdleLogout(me.data?.role === 'OWNER', () => {
    setLogoutReason('idle');
    void logout();
  });

  if (me.isPending) return <Spinner label="Abriendo la bodega…" />;
  if (me.isError) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div>
          <p className="text-xl font-bold">No se pudo conectar con el servidor</p>
          <p className="mt-2 text-stone-500">Revisa que el sistema esté encendido y que tengas internet.</p>
          <button className="mt-4 rounded-xl bg-brand-600 px-5 py-3 font-semibold text-white" onClick={() => me.refetch()}>
            Reintentar
          </button>
        </div>
      </div>
    );
  }
  if (!me.data) {
    return (
      <LoginPage
        onLogin={(user) => {
          markActivity(true);
          qc.setQueryData(['me'], user);
        }}
      />
    );
  }

  const user = me.data;
  const owner = user.role === 'OWNER';

  return (
    <AuthProvider value={{ user, logout }}>
      <Routes>
        <Route path="/visor-cliente" element={<VisorPage />} />
        <Route element={<Layout />}>
          <Route index element={<Navigate to="/pos" replace />} />
          <Route path="/pos" element={<PosPage />} />
          <Route path="/pedidos" element={<PedidosPage />} />
          <Route path="/inventario" element={<InventarioPage />} />
          <Route path="/caja" element={<CajaPage />} />
          <Route path="/fiados" element={<FiadosPage />} />
          <Route path="/ajustes" element={<AjustesPage />} />
          {owner && <Route path="/dashboard" element={<DashboardPage />} />}
          {owner && <Route path="/precios-rapidos" element={<PreciosPage />} />}
          <Route path="*" element={<Navigate to="/pos" replace />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}
