"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { Distribution, MonthlyFlow, Valuation } from "@/lib/api";
import { formatDate, formatMonth, formatMonthOf, formatTaka, formatTakaAxis, toNumber, TAKA } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

const axis = { fontSize: 12, fill: "#64748b" };

/** A taka amount held as a JavaScript number (chart data) in the full format. */
const taka = (v: unknown, fraction?: number) => formatTaka(BigInt(Math.round(Number(v) * 1e6)), { fraction });

export function NavChart({ data }: { data: Valuation[] }) {
  const { t } = useI18n();
  const points = data.map((v) => ({
    t: Number(v.timestamp),
    nav: toNumber(v.navPerShare, TAKA),
  }));
  if (points.length === 0) return null;
  const values = points.map((p) => p.nav);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.3, max * 0.01);
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <AreaChart data={points} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="nav" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0d9488" stopOpacity={0.25} />
              <stop offset="100%" stopColor="#0d9488" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#f1f5f9" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(x: number) => formatMonthOf(x)}
            tick={axis}
            tickLine={false}
            axisLine={false}
            minTickGap={40}
          />
          <YAxis
            domain={[min - pad, max + pad]}
            tickFormatter={(v: number) => taka(v)}
            tick={axis}
            tickLine={false}
            axisLine={false}
            width={76}
          />
          <Tooltip
            formatter={(v) => [taka(v), t("asset.navPerShare")]}
            labelFormatter={(x) => formatDate(Number(x))}
            contentStyle={{ borderRadius: 12, borderColor: "#e2e8f0", fontSize: 13 }}
          />
          <Area type="stepAfter" dataKey="nav" stroke="#0d9488" strokeWidth={2} fill="url(#nav)" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function IncomeChart({ data }: { data: Distribution[] }) {
  const { t } = useI18n();
  const bars = [...data]
    .reverse()
    .map((d) => ({ t: formatDate(d.timestamp), amount: toNumber(d.amount, TAKA) }));
  if (bars.length === 0) return null;
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer>
        <BarChart data={bars} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#f1f5f9" vertical={false} />
          <XAxis dataKey="t" tick={axis} tickLine={false} axisLine={false} minTickGap={20} />
          <YAxis
            tickFormatter={formatTakaAxis}
            tick={axis}
            tickLine={false}
            axisLine={false}
            width={64}
          />
          <Tooltip
            formatter={(v) => [taka(v), t("th.amount")]}
            contentStyle={{ borderRadius: 12, borderColor: "#e2e8f0", fontSize: 13 }}
          />
          <Bar dataKey="amount" fill="#1e3a8a" radius={[6, 6, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Monthly subscriptions and redemptions (bars, left axis) and income distributed (line, right axis),
 * oldest month first. Income has its own axis because one large issuance would flatten it.
 */
export function FlowsChart({ data }: { data: MonthlyFlow[] }) {
  const points = data.map((m) => ({
    month: formatMonth(m.month),
    Subscriptions: toNumber(m.subscriptions, TAKA),
    Redemptions: toNumber(m.redemptions, TAKA),
    Income: toNumber(m.income, TAKA),
  }));
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <ComposedChart data={points} margin={{ top: 10, right: 4, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid stroke="#f1f5f9" vertical={false} />
          <XAxis dataKey="month" tick={axis} tickLine={false} axisLine={false} minTickGap={12} />
          <YAxis yAxisId="flows" tickFormatter={formatTakaAxis} tick={axis} tickLine={false} axisLine={false} width={64} />
          <YAxis
            yAxisId="income"
            orientation="right"
            tickFormatter={formatTakaAxis}
            tick={{ ...axis, fill: "#1e3a8a" }}
            tickLine={false}
            axisLine={false}
            width={64}
          />
          <Tooltip
            formatter={(v, name) => [taka(v), name]}
            contentStyle={{ borderRadius: 12, borderColor: "#e2e8f0", fontSize: 13 }}
          />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "#475569" }} />
          <Bar yAxisId="flows" dataKey="Subscriptions" fill="#0d9488" radius={[4, 4, 0, 0]} />
          <Bar yAxisId="flows" dataKey="Redemptions" fill="#b45309" radius={[4, 4, 0, 0]} />
          <Line yAxisId="income" dataKey="Income" stroke="#1e3a8a" strokeWidth={2} dot={{ r: 3 }} type="linear" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

const SLICE_COLOURS = ["#0d9488", "#1e3a8a", "#b45309", "#7c3aed", "#be123c"];

export function AllocationChart({ data }: { data: { name: string; value: number }[] }) {
  if (data.length === 0) return null;
  return (
    <div className="h-48 w-full">
      <ResponsiveContainer>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={2}>
            {data.map((_, i) => (
              <Cell key={i} fill={SLICE_COLOURS[i % SLICE_COLOURS.length]} />
            ))}
          </Pie>
          <Tooltip
            formatter={(v, name) => [taka(v, 0), name]}
            contentStyle={{ borderRadius: 12, borderColor: "#e2e8f0", fontSize: 13 }}
          />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export { SLICE_COLOURS };
