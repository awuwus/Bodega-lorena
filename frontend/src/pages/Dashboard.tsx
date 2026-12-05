import { useQuery } from '@tanstack/react-query';
import type { PaymentMethod, ReportTotals } from '@bodega/shared';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, ErrorBox, PageHeader, ProductImage, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { addDays, cn, dayLabel, errorMessage, formatSoles, limaDateKey, qtyLabel } from '../lib/format';

// Colores por entidad (orden fijo de la paleta validada): el color sigue al método, no a su posición.
const C = { sales: '#257de0', profit: '#008a17', grid: '#e7e5e4', axis: '#78716c' };
const METHOD: Record<PaymentMethod, { label: string; color: string }> = {
  CASH: { label: 'Efectivo', color: '#257de0' },
  YAPE: { label: 'Yape', color: '#6a4ce2' },
  PLIN: { label: 'Plin', color: '#00b894' },
  FIADO: { label: 'Fiado', color: '#f2a600' },
};

type Period = 'today' | 'yesterday' | '7' | '30';
const PERIODS: Array<[Period, string]> = [['today', 'Hoy'], ['yesterday', 'Ayer'], ['7', '7 días'], ['30', '30 días']];

function range(p: Period): { from: string; to: string } {
  const today = limaDateKey();
  if (p === 'today') return { from: today, to: today };
  if (p === 'yesterday') { const y = addDays(today, -1); return { from: y, to: y }; }
  return { from: addDays(today, p === '7' ? -6 : -29), to: today };
}

function delta(now: number, before: number): { text: string; up: boolean } | null {
  if (before <= 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return { text: `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs. periodo anterior`, up: pct >= 0 };
}

function Kpi({ label, value, now, before, tone }: { label: string; value: string; now?: number; before?: number; tone?: string }) {
  const d = now !== undefined && before !== undefined ? delta(now, before) : null;
  return (
    <Card>
      <div className="text-sm font-semibold text-stone-500">{label}</div>
      <div className="tabular text-4xl font-extrabold" style={{ color: tone }}>{value}</div>
      {d && <div className={cn('text-sm font-semibold', d.up ? 'text-brand-700' : 'text-red-600')}>{d.text}</div>}
    </Card>
  );
}

function Tip({ active, payload, label, fmt }: { active?: boolean; payload?: Array<{ name: string; value: number; color: string }>; label?: string | number; fmt?: (l: string | number) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-stone-200 bg-white p-2.5 text-sm shadow-lg">
      <div className="mb-1 font-bold">{fmt ? fmt(label ?? '') : label}</div>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />{p.name}: <b className="tabular">{formatSoles(p.value)}</b></div>
      ))}
    </div>
  );
}

export function DashboardPage() {
  const [period, setPeriod] = useState<Period>('7');
  const { from, to } = range(period);
  const report = useQuery({ queryKey: ['report', from, to], queryFn: () => api.report(from, to), refetchInterval: 60_000 });
  const r = report.data;
  const t: ReportTotals | undefined = r?.totals;
  const p: ReportTotals | undefined = r?.previous;

  // Se muestran de 5 a 22 h, y se amplía si hubo ventas fuera de ese horario.
  const active = r?.byHour.filter((h) => h.tickets > 0).map((h) => h.hour) ?? [];
  const firstHour = Math.min(5, ...active);
  const lastHour = Math.max(22, ...active);
  const hours = r ? r.byHour.filter((h) => h.hour >= firstHour && h.hour <= lastHour) : [];
  const maxCat = Math.max(1, ...(r?.byCategory.map((c) => c.revenueCents) ?? [1]));
  const payTotal = r?.byPayment.reduce((s, x) => s + x.amountCents, 0) ?? 0;

  return (
    <div className="scroll-thin h-full overflow-y-auto p-5">
      <PageHeader title="Ventas" subtitle="Cómo va el negocio" actions={
        <div className="flex rounded-xl bg-stone-200 p-1">{PERIODS.map(([k, l]) => <button key={k} onClick={() => setPeriod(k)} className={cn('rounded-lg px-4 py-2 font-bold', period === k ? 'bg-white shadow' : 'text-stone-600')}>{l}</button>)}</div>
      } />
      {report.isPending ? <Spinner /> : report.isError || !r || !t || !p ? <ErrorBox message={errorMessage(report.error)} onRetry={() => report.refetch()} /> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Kpi label="Ventas" value={formatSoles(t.revenueCents)} now={t.revenueCents} before={p.revenueCents} />
            <Kpi label="Ganancia" value={formatSoles(t.profitCents)} now={t.profitCents} before={p.profitCents} tone={C.profit} />
            <Kpi label="Tickets" value={String(t.tickets)} now={t.tickets} before={p.tickets} />
            <Kpi label="Ticket promedio" value={formatSoles(t.avgTicketCents)} now={t.avgTicketCents} before={p.avgTicketCents} />
            <Kpi label="Merma (pérdida)" value={formatSoles(t.wasteCents)} tone={t.wasteCents > 0 ? '#ec4647' : undefined} />
          </div>

          <div className="grid gap-5 xl:grid-cols-[2fr_1fr]">
            <Card>
              <div className="mb-1 flex items-center justify-between">
                <h2 className="text-lg font-extrabold">{r.byDay.length > 1 ? 'Ventas y ganancia por día' : 'Ventas por hora'}</h2>
                <div className="flex gap-4 text-sm"><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full" style={{ background: C.sales }} />Ventas</span><span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full" style={{ background: C.profit }} />Ganancia</span></div>
              </div>
              <div className="h-72">
                {r.byDay.length > 1 ? (
                  <ResponsiveContainer>
                    <LineChart data={r.byDay.map((d) => ({ date: d.date, Ventas: d.revenueCents / 100, Ganancia: d.profitCents / 100 }))} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={C.grid} vertical={false} />
                      <XAxis dataKey="date" tickFormatter={(d: string) => dayLabel(d).replace('.', '')} tick={{ fill: C.axis, fontSize: 12 }} axisLine={false} tickLine={false} minTickGap={24} />
                      <YAxis tickFormatter={(v: number) => `S/ ${v}`} tick={{ fill: C.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={64} />
                      <Tooltip content={<Tip fmt={(l) => dayLabel(String(l))} />} />
                      <Line type="monotone" dataKey="Ventas" stroke={C.sales} strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} />
                      <Line type="monotone" dataKey="Ganancia" stroke={C.profit} strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <HourBars hours={hours} />
                )}
              </div>
            </Card>

            <Card>
              <h2 className="mb-3 text-lg font-extrabold">¿Cómo pagan?</h2>
              {payTotal === 0 ? <p className="text-stone-500">Sin ventas en este periodo.</p> : (
                <>
                  <div className="flex h-5 gap-0.5 overflow-hidden rounded-full">
                    {r.byPayment.map((x) => <div key={x.method} style={{ width: `${(x.amountCents / payTotal) * 100}%`, background: METHOD[x.method].color }} title={METHOD[x.method].label} />)}
                  </div>
                  <ul className="mt-4 space-y-3">
                    {[...r.byPayment].sort((a, b) => b.amountCents - a.amountCents).map((x) => (
                      <li key={x.method} className="flex items-center gap-3">
                        <span className="h-3 w-3 rounded-full" style={{ background: METHOD[x.method].color }} />
                        <span className="flex-1 font-semibold">{METHOD[x.method].label}</span>
                        <span className="tabular text-stone-500">{Math.round((x.amountCents / payTotal) * 100)}%</span>
                        <b className="tabular w-24 text-right">{formatSoles(x.amountCents)}</b>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            {r.byDay.length > 1 && (
              <Card>
                <h2 className="mb-1 text-lg font-extrabold">¿A qué hora se vende?</h2>
                <p className="mb-2 text-sm text-stone-500">Tickets por hora en el periodo</p>
                <div className="h-56"><HourBars hours={hours} metric="tickets" /></div>
              </Card>
            )}
            <Card>
              <h2 className="mb-3 text-lg font-extrabold">Por categoría</h2>
              <ul className="space-y-2.5">
                {r.byCategory.slice(0, 8).map((c) => (
                  <li key={c.category}>
                    <div className="mb-0.5 flex justify-between text-sm"><span className="font-semibold">{c.category}</span><span className="tabular font-bold">{formatSoles(c.revenueCents)}</span></div>
                    <div className="h-3 overflow-hidden rounded-r-md bg-stone-100"><div className="h-full rounded-r-md" style={{ width: `${(c.revenueCents / maxCat) * 100}%`, background: C.sales }} /></div>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-[3fr_2fr]">
            <Card>
              <h2 className="mb-3 text-lg font-extrabold">Lo más vendido</h2>
              <ul className="divide-y divide-stone-100">
                {r.topProducts.slice(0, 10).map((x, i) => (
                  <li key={x.productId} className="flex items-center gap-3 py-2">
                    <span className="w-5 text-center font-bold text-stone-400">{i + 1}</span>
                    <ProductImage imageUrl={x.imageUrl} icon={x.icon} name={x.name} className="h-11 w-11 rounded-lg bg-stone-50" />
                    <div className="min-w-0 flex-1"><div className="truncate font-bold">{x.name}</div><div className="text-sm text-stone-500">{qtyLabel(x.quantityMilli, x.saleType)}</div></div>
                    <div className="text-right"><div className="tabular font-bold">{formatSoles(x.revenueCents)}</div><div className="tabular text-xs font-semibold text-brand-700">+{formatSoles(x.profitCents)}</div></div>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <h2 className="mb-3 text-lg font-extrabold">⚠️ Por reponer</h2>
              {r.lowStock.length === 0 ? <p className="text-stone-500">Todo con stock suficiente 👌</p> : (
                <ul className="divide-y divide-stone-100">
                  {r.lowStock.slice(0, 10).map((x) => (
                    <li key={x.productId} className="flex items-center gap-3 py-2">
                      <ProductImage imageUrl={x.imageUrl} icon={x.icon} name={x.name} className="h-10 w-10 rounded-lg bg-stone-50" />
                      <span className="flex-1 truncate font-semibold">{x.name}</span>
                      <span className="tabular font-bold text-red-600">{x.saleType === 'WEIGHT' ? `${x.stock.toFixed(1)} kg` : `${x.stock} u`}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

function HourBars({ hours, metric = 'revenue' }: { hours: Array<{ hour: number; tickets: number; revenueCents: number }>; metric?: 'revenue' | 'tickets' }) {
  const data = hours.map((h) => ({ hora: `${h.hour}h`, Ventas: h.revenueCents / 100, Tickets: h.tickets }));
  return (
    <ResponsiveContainer>
      <BarChart data={data} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="hora" tick={{ fill: C.axis, fontSize: 12 }} axisLine={false} tickLine={false} interval={1} />
        <YAxis tick={{ fill: C.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={metric === 'revenue' ? 64 : 36} tickFormatter={(v: number) => (metric === 'revenue' ? `S/ ${v}` : String(v))} />
        <Tooltip cursor={{ fill: '#f5f5f4' }} formatter={(v) => (metric === 'revenue' ? formatSoles(Number(v) * 100) : `${v} tickets`)} labelFormatter={(l) => `Hora ${l}`} />
        <Bar dataKey={metric === 'revenue' ? 'Ventas' : 'Tickets'} fill={C.sales} radius={[4, 4, 0, 0]} maxBarSize={26} />
      </BarChart>
    </ResponsiveContainer>
  );
}
