"use client";

import { useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useOrderFlow } from "@/app/hooks/use-order-flow";
import { cn } from "@/app/lib/utils";

const GREEN = "#34d399";
const RED = "#f87171";
const GOLD = "#f5b53f";

function fmtAmt(n: number, sign = false) {
  if (!Number.isFinite(n)) return "—";
  const s = sign && n > 0 ? "+" : n < 0 ? "-" : sign ? "+" : "";
  const a = Math.abs(n);
  let body: string;
  if (a >= 1_000_000) body = (a / 1_000_000).toFixed(2) + "M";
  else if (a >= 1_000) body = (a / 1_000).toFixed(2) + "K";
  else if (a >= 1) body = a.toFixed(2);
  else body = a.toPrecision(3);
  return `${s}${body}`;
}

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "backdrop-blur-xl bg-white/[0.04] border border-white/10 rounded-2xl p-4 flex flex-col",
        className
      )}
    >
      {children}
    </div>
  );
}

function BarTip({ active, payload, base }: any) {
  if (!active || !payload?.length) return null;
  const v = payload[0].value as number;
  return (
    <div className="bg-black/85 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs">
      <span className={v >= 0 ? "text-emerald-400" : "text-red-400"}>
        {fmtAmt(v, true)} {base}
      </span>
    </div>
  );
}

function AreaTip({ active, payload, base }: any) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="bg-black/85 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs">
      <div className="text-white/50">{p.t} UTC</div>
      <div className="text-amber-300 tabular-nums">
        {fmtAmt(p.value, true)} {base}
      </div>
    </div>
  );
}

export function OrderFlowPanel({ symbol }: { symbol: string }) {
  const flow = useOrderFlow(symbol);
  const base = flow?.base ?? symbol.replace(/USDT$/, "");
  const live = flow?.connected;

  // 5 interval bars from the cumulative curve (delta per chunk = net inflow in window)
  const segments = useMemo(() => {
    const s = flow?.series ?? [];
    if (s.length < 2) return [] as { label: string; value: number }[];
    const N = 5;
    const chunk = s.length / N;
    const out: { label: string; value: number }[] = [];
    for (let i = 0; i < N; i++) {
      const a = Math.floor(i * chunk);
      const b = i === N - 1 ? s.length - 1 : Math.floor((i + 1) * chunk);
      out.push({ label: `T${i + 1}`, value: Number((s[b].value - s[a].value).toFixed(6)) });
    }
    return out;
  }, [flow?.series]);

  const segSum = segments.reduce((a, b) => a + b.value, 0);
  const cum = flow?.cumulativeLarge ?? 0;
  const series = flow?.series ?? [];
  const rows = flow?.rows ?? [];
  const total = flow?.total;

  return (
    <div className="backdrop-blur-xl bg-white/[0.03] border border-white/10 rounded-2xl p-5">
      {/* header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-amber-400/15 flex items-center justify-center">
            <Activity className="w-4 h-4 text-amber-300" />
          </div>
          <div>
            <h3 className="text-white font-semibold text-sm leading-tight">Order Flow · {base}</h3>
            <p className="text-white/40 text-[11px] leading-tight">
              Large-trade net inflow ≥ $10k · live from Bybit trades
            </p>
          </div>
        </div>
        <span
          className={cn(
            "flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-full",
            live ? "text-emerald-400 bg-emerald-400/10" : "text-white/40 bg-white/10"
          )}
        >
          <span className={cn("w-1.5 h-1.5 rounded-full", live ? "bg-emerald-400 animate-pulse" : "bg-white/40")} />
          {live ? "live" : "connecting"}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Card 1 — interval bars */}
        <Card>
          <div className="flex items-baseline justify-between mb-1">
            <span className="text-white/50 text-[11px] uppercase tracking-wide">Net inflow · 5 intervals</span>
          </div>
          <div className="flex items-baseline gap-2 mb-2">
            <span className={cn("text-xl font-bold tabular-nums", segSum >= 0 ? "text-emerald-400" : "text-red-400")}>
              {fmtAmt(segSum, true)}
            </span>
            <span className="text-white/40 text-xs">{base}</span>
          </div>
          <div className="h-[140px] -ml-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={segments} margin={{ top: 18, right: 6, left: 6, bottom: 0 }}>
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.15)" />
                <XAxis dataKey="label" tick={{ fill: "rgba(255,255,255,0.35)", fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} content={<BarTip base={base} />} />
                <Bar dataKey="value" radius={[4, 4, 4, 4]} maxBarSize={34}>
                  {segments.map((s, i) => (
                    <Cell key={i} fill={s.value >= 0 ? GREEN : RED} />
                  ))}
                  <LabelList
                    dataKey="value"
                    position="top"
                    formatter={(v: number) => fmtAmt(v)}
                    style={{ fill: "rgba(255,255,255,0.6)", fontSize: 10 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* Card 2 — cumulative area */}
        <Card>
          <div className="flex items-baseline justify-between mb-1">
            <span className="text-white/50 text-[11px] uppercase tracking-wide">Cumulative net inflow</span>
          </div>
          <div className="flex items-baseline gap-2 mb-2">
            <span className={cn("text-xl font-bold tabular-nums", cum >= 0 ? "text-amber-300" : "text-red-400")}>
              {fmtAmt(cum, true)}
            </span>
            <span className="text-white/40 text-xs">{base}</span>
          </div>
          <div className="h-[140px] -ml-2">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} margin={{ top: 6, right: 6, left: 6, bottom: 0 }}>
                <defs>
                  <linearGradient id="ofGold" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={GOLD} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={GOLD} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" />
                <XAxis dataKey="t" tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 9 }} axisLine={false} tickLine={false} minTickGap={40} />
                <YAxis hide domain={["auto", "auto"]} />
                <Tooltip content={<AreaTip base={base} />} />
                <Area type="monotone" dataKey="value" stroke={GOLD} strokeWidth={2} fill="url(#ofGold)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* Card 3 — orders table */}
        <Card>
          <span className="text-white/50 text-[11px] uppercase tracking-wide mb-2">Orders by size</span>
          <div className="text-[11px]">
            <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 text-white/35 pb-1.5 border-b border-white/10">
              <span>Tier</span>
              <span className="text-right">Buy / Sell ({base})</span>
              <span className="text-right">Inflow</span>
            </div>
            {rows.map((r) => (
              <div
                key={r.name}
                className="grid grid-cols-[1fr_auto_auto] gap-x-3 py-2 border-b border-white/[0.06] items-center"
              >
                <span className="text-white/80 font-medium">{r.name}</span>
                <span className="text-right tabular-nums">
                  <span className="text-emerald-400">{fmtAmt(r.buyVol)}</span>
                  <span className="text-white/25 text-[9px] ml-0.5">({r.buyCount})</span>
                  <span className="text-white/20 mx-1">/</span>
                  <span className="text-red-400">{fmtAmt(r.sellVol)}</span>
                  <span className="text-white/25 text-[9px] ml-0.5">({r.sellCount})</span>
                </span>
                <span
                  className={cn(
                    "text-right tabular-nums font-semibold flex items-center justify-end gap-0.5",
                    r.inflow >= 0 ? "text-emerald-400" : "text-red-400"
                  )}
                >
                  {r.inflow >= 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                  {fmtAmt(r.inflow, true)}
                </span>
              </div>
            ))}
            {total && (
              <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 pt-2 items-center">
                <span className="text-white font-semibold">Total</span>
                <span className="text-right tabular-nums">
                  <span className="text-emerald-400">{fmtAmt(total.buyVol)}</span>
                  <span className="text-white/20 mx-1">/</span>
                  <span className="text-red-400">{fmtAmt(total.sellVol)}</span>
                </span>
                <span
                  className={cn(
                    "text-right tabular-nums font-bold",
                    total.inflow >= 0 ? "text-emerald-400" : "text-red-400"
                  )}
                >
                  {fmtAmt(total.inflow, true)}
                </span>
              </div>
            )}
          </div>
          <p className="text-white/30 text-[10px] mt-auto pt-3">
            {flow?.tradeCount?.toLocaleString() ?? 0} trades aggregated · {base}/USDT
          </p>
        </Card>
      </div>
    </div>
  );
}
