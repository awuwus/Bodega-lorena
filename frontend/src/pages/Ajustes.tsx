import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiSettings } from '@bodega/shared';
import { useEffect, useRef, useState } from 'react';
import { Button, Card, Field, inputClass, PageHeader, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { cn, dateLabel, errorMessage, relativeTime } from '../lib/format';
import { useAuth, useBackupHealth, useCatalog } from '../lib/hooks';
import { resizeImageToDataUrl } from '../lib/image';
import { useScale } from '../lib/scale';
import { useToast } from '../lib/toast';

function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-5 w-5 accent-green-600" />
      <span><span className="font-semibold">{label}</span>{hint && <span className="block text-sm text-stone-500">{hint}</span>}</span>
    </label>
  );
}

export function AjustesPage() {
  const { user } = useAuth();
  const owner = user.role === 'OWNER';
  return (
    <div className="scroll-thin h-full overflow-y-auto p-5">
      <PageHeader title="Ajustes" subtitle={`Sesión de ${user.name} (${owner ? 'dueña' : 'cajero'})`} />
      <div className="grid gap-5 xl:grid-cols-2">
        {owner && <Backups />}
        <Password />
        {owner && <Store />}
        {owner && <PaymentQr />}
        <ScaleCard />
        {owner && <Users />}
        <Credits />
      </div>
    </div>
  );
}

/** "03-dic., 03:00 a. m. (hace 2 h)": la parte relativa solo si es del último día. */
const when = (iso: string) => {
  const rel = relativeTime(iso);
  const abs = dateLabel(iso, true);
  return rel === abs ? abs : `${abs} (${rel})`;
};

function Backups() {
  const { status, level, problem, isError } = useBackupHealth(true);
  const last = status?.last;
  return (
    <Card className={cn('space-y-2', level === 'warn' && 'border-2 border-red-300 bg-red-50')}>
      <h2 className="text-xl font-extrabold">💾 Respaldos</h2>
      {isError ? (
        <p className="text-stone-600">No se pudo consultar el estado de los respaldos.</p>
      ) : !status ? (
        <Spinner />
      ) : level === 'off' ? (
        <p className="text-stone-600">
          Este equipo no hace respaldos automáticos. En el servidor de la bodega se hacen solos todos los días (ver “Respaldos” en el README).
        </p>
      ) : (
        <>
          <p className={cn('text-lg font-bold', level === 'ok' ? 'text-green-700' : 'text-red-700')}>
            {level === 'ok' ? '✅ Todo bien: la información se copia sola cada día.' : `⚠️ ${problem}`}
          </p>
          {last && (
            <p className="text-sm text-stone-600">
              {last.ok ? 'Último respaldo' : 'Último intento'}: {when(last.at)}
              {' · '}
              {last.ok
                ? `${last.sizeKb >= 1024 ? `${(last.sizeKb / 1024).toFixed(1)} MB` : `${last.sizeKb} KB`} · ${last.cloud ? 'copiado también a la nube ☁️' : 'solo en el servidor (sin copia en la nube)'}`
                : last.error.replace(/^Falló en: /, 'falló al ')}
            </p>
          )}
          {level === 'warn' && <p className="text-sm text-stone-600">Avisa a quien instaló el sistema: mientras tanto todo sigue funcionando, pero sin copia de seguridad nueva.</p>}
        </>
      )}
    </Card>
  );
}

function Password() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: () => { toast('Contraseña cambiada', 'ok'); setCurrent(''); setNext(''); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Card className="space-y-3">
      <h2 className="text-xl font-extrabold">🔑 Cambiar mi contraseña</h2>
      <Field label="Contraseña actual"><input type="password" className={inputClass} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" /></Field>
      <Field label="Contraseña nueva (mínimo 8 caracteres)"><input type="password" className={inputClass} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></Field>
      <Button variant="primary" disabled={!current || next.length < 8 || m.isPending} onClick={() => m.mutate()}>Cambiar contraseña</Button>
    </Card>
  );
}

function Store() {
  const { settings } = useCatalog();
  const qc = useQueryClient();
  const toast = useToast();
  const [s, setS] = useState<ApiSettings | null>(null);
  useEffect(() => { if (settings && !s) setS(settings); }, [settings, s]);
  const save = useMutation({
    mutationFn: () => api.saveSettings(s!),
    onSuccess: () => { toast('Ajustes guardados', 'ok'); void qc.invalidateQueries({ queryKey: ['catalog'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!s) return <Card><Spinner /></Card>;
  const set = <K extends keyof ApiSettings>(k: K, v: ApiSettings[K]) => setS({ ...s, [k]: v });
  const text = (k: 'storeName' | 'address' | 'phone' | 'ruc' | 'ticketFooter') => ({ value: s[k] ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, (k === 'storeName' ? e.target.value : e.target.value || null) as never) });
  return (
    <Card className="space-y-3 xl:row-span-2">
      <h2 className="text-xl font-extrabold">🏪 Mi bodega y el cobro</h2>
      <Field label="Nombre de la bodega"><input className={inputClass} {...text('storeName')} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Dirección"><input className={inputClass} {...text('address')} /></Field>
        <Field label="Teléfono"><input className={inputClass} {...text('phone')} /></Field>
        <Field label="RUC (opcional)"><input className={inputClass} {...text('ruc')} /></Field>
        <Field label="Mensaje al pie del ticket"><input className={inputClass} {...text('ticketFooter')} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Ancho del ticket"><select className={inputClass} value={s.ticketWidthMm} onChange={(e) => set('ticketWidthMm', Number(e.target.value))}><option value={58}>58 mm</option><option value={80}>80 mm</option></select></Field>
        <Field label="Yape (celular)"><input className={inputClass} value={s.yapePhone ?? ''} onChange={(e) => set('yapePhone', e.target.value || null)} /></Field>
        <Field label="Plin (celular)"><input className={inputClass} value={s.plinPhone ?? ''} onChange={(e) => set('plinPhone', e.target.value || null)} /></Field>
      </div>
      <Switch checked={s.printTicketByDefault} onChange={(v) => set('printTicketByDefault', v)} label="Imprimir el ticket al cobrar" />
      <Switch checked={s.beepEnabled} onChange={(v) => set('beepEnabled', v)} label="Sonidos (pitido al agregar y al cobrar)" />
      <div className="rounded-2xl bg-stone-50 p-3">
        <Switch checked={s.roundingEnabled} onChange={(v) => set('roundingEnabled', v)} label="Redondear el total" hint="Evita vueltos de 1 o 2 céntimos. Por defecto el redondeo es a favor del cliente." />
        {s.roundingEnabled && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Redondear a"><select className={inputClass} value={s.roundingStepCents} onChange={(e) => set('roundingStepCents', Number(e.target.value))}><option value={5}>S/ 0.05</option><option value={10}>S/ 0.10</option></select></Field>
            <Field label="Modo"><select className={inputClass} value={s.roundingMode} onChange={(e) => set('roundingMode', e.target.value as ApiSettings['roundingMode'])}><option value="DOWN">Hacia abajo (a favor del cliente)</option><option value="NEAREST">Al más cercano</option></select></Field>
          </div>
        )}
      </div>
      <div className="rounded-2xl bg-stone-50 p-3">
        <p className="mb-2 font-bold">⚖️ Balanza</p>
        <Switch checked={s.scaleAutoAdd} onChange={(v) => set('scaleAutoAdd', v)} label="Agregar solo cuando el peso se estabiliza" />
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label="Esperar (ms)"><input className={inputClass} type="number" value={s.scaleStableMs} onChange={(e) => set('scaleStableMs', Number(e.target.value))} /></Field>
          <Field label="Peso mínimo (kg)"><input className={inputClass} type="number" step="0.005" value={s.scaleMinWeightKg} onChange={(e) => set('scaleMinWeightKg', Number(e.target.value))} /></Field>
          <Field label="Peso de la bolsa (kg)"><input className={inputClass} type="number" step="0.001" value={s.bagTareKg} onChange={(e) => set('bagTareKg', Number(e.target.value))} /></Field>
        </div>
        <Field label="Prefijo de etiquetas de bolsa (20 a 29)"><input className={cn(inputClass, 'mt-3 max-w-24')} value={s.prepackPrefix} onChange={(e) => set('prepackPrefix', e.target.value)} /></Field>
      </div>
      <Button variant="primary" size="lg" disabled={save.isPending} onClick={() => save.mutate()}>Guardar ajustes</Button>
    </Card>
  );
}

function PaymentQr() {
  const qr = useQuery({ queryKey: ['payment-qr'], queryFn: api.paymentQr });
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (patch: { yapeQrImage?: string | null; plinQrImage?: string | null }) => api.savePaymentQr({ ...qr.data!, ...patch }),
    onSuccess: () => { toast('QR guardado', 'ok'); void qc.invalidateQueries({ queryKey: ['payment-qr'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const yape = useRef<HTMLInputElement>(null);
  const plin = useRef<HTMLInputElement>(null);
  const pick = async (file: File, key: 'yapeQrImage' | 'plinQrImage') => {
    try { save.mutate({ [key]: await resizeImageToDataUrl(file, 480) }); } catch (e) { toast(errorMessage(e), 'error'); }
  };
  return (
    <Card>
      <h2 className="mb-1 text-xl font-extrabold">📱 Códigos QR de Yape y Plin</h2>
      <p className="mb-3 text-sm text-stone-500">Captura el QR desde tu app y súbelo: se muestra al cobrar y en la pantalla del cliente.</p>
      {!qr.data ? <Spinner /> : (
        <div className="grid grid-cols-2 gap-4">
          {([['Yape', 'yapeQrImage', yape], ['Plin', 'plinQrImage', plin]] as const).map(([label, key, ref]) => (
            <div key={key} className="text-center">
              <div className="mx-auto grid h-40 w-40 place-items-center overflow-hidden rounded-xl border border-stone-200 bg-stone-50">{qr.data[key] ? <img src={qr.data[key]!} alt={`QR ${label}`} className="h-full w-full object-contain" /> : <span className="text-sm text-stone-400">Sin QR</span>}</div>
              <input ref={ref} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f, key); e.target.value = ''; }} />
              <Button size="sm" className="mt-2" onClick={() => ref.current?.click()}>Subir QR de {label}</Button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function ScaleCard() {
  const scale = useScale();
  const serial = scale.source === 'serial';
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const silentMs = scale.lastReadingAt ? now - scale.lastReadingAt : null;
  return (
    <Card className="space-y-3">
      <h2 className="text-xl font-extrabold">🔌 Balanza</h2>
      {scale.serialSupported ? (
        <>
          <p className="text-sm text-stone-500">
            Conecta la balanza por USB/serie (Chrome o Edge). Envía el peso sin parar y el número se actualiza en vivo; al pesar,
            el producto se agrega solo cuando el peso se queda quieto. La primera vez eliges el puerto; después se conecta sola.
          </p>
          <div className={cn('rounded-2xl p-4 text-center', serial ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-500')}>
            <div className="tabular text-5xl font-extrabold">{scale.weightKg.toFixed(3)} kg</div>
            <div className="mt-1 text-sm">
              {serial
                ? scale.weightKg > 0 && scale.stableSince === null
                  ? 'Moviéndose…'
                  : 'Quieto'
                : 'Sin balanza (simulador)'}
              {scale.tareKg > 0 && ` · tara ${scale.tareKg.toFixed(3)} kg`}
            </div>
            {serial && (
              <div className="mt-2 font-mono text-xs text-stone-400">
                Última línea: {scale.lastLine ?? '—'} {silentMs !== null && silentMs > 3000 && <span className="text-amber-300">(sin datos hace {Math.round(silentMs / 1000)} s)</span>}
              </div>
            )}
          </div>
          <Field label="Velocidad (baudios)">
            <select className={inputClass} value={scale.baudRate} onChange={(e) => scale.setBaud(Number(e.target.value))} disabled={serial}>
              {[1200, 2400, 4800, 9600, 19200, 38400].map((b) => <option key={b}>{b}</option>)}
            </select>
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            {serial ? <Button onClick={() => void scale.disconnect()}>Desconectar</Button> : <Button variant="primary" onClick={() => void scale.connect()}>Conectar balanza</Button>}
            <Button onClick={scale.zero} disabled={!serial && scale.weightKg === 0}>Poner en cero</Button>
            {scale.tareKg > 0 && <Button variant="ghost" onClick={scale.clearTare}>Quitar tara</Button>}
          </div>
          {serial && scale.lastLine === null && <p className="text-sm text-amber-700">Conectada pero aún no llega ningún peso: revisa los baudios (prueba 9600 o 2400) o que la balanza esté en modo de envío continuo.</p>}
          {scale.error && <p className="text-sm font-semibold text-red-600">{scale.error}</p>}
        </>
      ) : (
        <p className="text-stone-500">Este navegador no puede conectar balanzas. Usa Chrome o Edge en la computadora de la caja.</p>
      )}
    </Card>
  );
}

function Users() {
  const users = useQuery({ queryKey: ['users'], queryFn: api.users });
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ name: '', username: '', password: '', role: 'CASHIER' as 'OWNER' | 'CASHIER' });
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });
  const create = useMutation({
    mutationFn: () => api.createUser(form),
    onSuccess: () => { toast('Usuario creado', 'ok'); setForm({ name: '', username: '', password: '', role: 'CASHIER' }); void refresh(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) => api.updateUser(id, { isActive }),
    onSuccess: () => void refresh(),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Card className="space-y-3">
      <h2 className="text-xl font-extrabold">👥 Usuarios</h2>
      {users.isPending ? <Spinner /> : (
        <ul className="divide-y divide-stone-100">
          {users.data?.map((u) => (
            <li key={u.id} className="flex items-center gap-3 py-2">
              <div className="grid h-10 w-10 place-items-center rounded-full bg-brand-100 font-bold text-brand-800">{u.name.charAt(0)}</div>
              <div className="flex-1"><div className="font-bold">{u.name} <span className="text-sm font-normal text-stone-400">@{u.username}</span></div><div className="text-sm text-stone-500">{u.role === 'OWNER' ? 'Dueña' : 'Cajero'}{!u.isActive && ' · desactivado'}</div></div>
              <Button size="sm" onClick={() => toggle.mutate({ id: u.id, isActive: !u.isActive })}>{u.isActive ? 'Desactivar' : 'Activar'}</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-2 rounded-2xl bg-stone-50 p-3 sm:grid-cols-2">
        <input className={inputClass} placeholder="Nombre" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className={inputClass} placeholder="Usuario (ej. maria)" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoCapitalize="none" />
        <input className={inputClass} type="password" placeholder="Contraseña (8+)" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
        <select className={inputClass} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'OWNER' | 'CASHIER' })}><option value="CASHIER">Cajero</option><option value="OWNER">Dueña</option></select>
        <Button variant="primary" className="sm:col-span-2" disabled={form.name.length < 2 || form.username.length < 3 || form.password.length < 8 || create.isPending} onClick={() => create.mutate()}>Crear usuario</Button>
      </div>
    </Card>
  );
}

function Credits() {
  const manifest = useQuery({ queryKey: ['img-manifest'], queryFn: async () => (await fetch('/img/products/manifest.json')).json() as Promise<Record<string, { source: string; credit: string }>>, staleTime: Infinity });
  const entries = Object.entries(manifest.data ?? {});
  return (
    <Card>
      <h2 className="mb-1 text-xl font-extrabold">🖼️ Créditos de las imágenes</h2>
      <p className="mb-2 text-sm text-stone-500">Las ilustraciones 3D son de Microsoft Fluent Emoji (MIT). Las fotos de empaques vienen de Open Food Facts (CC BY-SA). Puedes cambiar cualquiera por tu propia foto en Inventario.</p>
      <ul className="scroll-thin max-h-48 overflow-y-auto text-sm text-stone-600">
        {entries.map(([slug, v]) => <li key={slug} className="border-t border-stone-100 py-1"><b>{slug}</b> · {v.credit}</li>)}
      </ul>
    </Card>
  );
}
