import { useState, type FormEvent } from 'react';
import type { ApiUser } from '@bodega/shared';
import { Button, inputClass } from '../components/ui';
import { api } from '../lib/api';
import { errorMessage } from '../lib/format';
import { takeLogoutReason } from '../lib/idle';

export function LoginPage({ onLogin }: { onLogin: (user: ApiUser) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice] = useState(() => takeLogoutReason());

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.login(username, password);
      onLogin(user);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid h-full place-items-center bg-gradient-to-br from-brand-700 to-brand-800 p-4">
      <form onSubmit={submit} className="pop w-full max-w-sm rounded-3xl bg-white p-8 shadow-2xl">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 grid h-20 w-20 place-items-center rounded-3xl bg-brand-100 text-5xl">🏪</div>
          <h1 className="text-2xl font-extrabold text-stone-800">Mi Bodega</h1>
          <p className="text-stone-500">Ingresa para empezar a vender</p>
        </div>
        {notice === 'idle' && (
          <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">
            🔒 Por seguridad se cerró la sesión de la dueña tras 30 minutos sin uso. Vuelve a ingresar.
          </p>
        )}
        <label className="mb-1 block text-sm font-semibold text-stone-600">Usuario</label>
        <input className={inputClass} value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" autoCapitalize="none" />
        <label className="mb-1 mt-4 block text-sm font-semibold text-stone-600">Contraseña</label>
        <input className={inputClass} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        {error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</p>}
        <Button type="submit" variant="primary" size="lg" className="mt-6 w-full" disabled={busy || !username || !password}>
          {busy ? 'Entrando…' : 'Entrar'}
        </Button>
      </form>
    </div>
  );
}
