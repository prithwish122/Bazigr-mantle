"use client";

import { useEffect, useState } from "react";
import { TokenSearch } from "@/app/components/dashboard/token-search";
import { TradingViewChart } from "@/app/components/dashboard/tradingview-chart";
import { OrderFlowPanel } from "@/app/components/dashboard/order-flow-panel";
import { useBybitTicker } from "@/app/hooks/use-bybit-ticker";
import { useSelectedToken } from "@/app/components/dashboard/selected-token";
import { cn } from "@/app/lib/utils";

function fmt(n: number | null | undefined, opts?: Intl.NumberFormatOptions) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2, ...opts });
  if (n >= 1) return n.toFixed(4);
  return n.toPrecision(4);
}

function fmtCompact(n: number | null | undefined) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
}

function Metric({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-white/40 text-[11px]">{label}</span>
      <span className={cn("text-white text-sm font-semibold tabular-nums", accent)}>{value}</span>
    </div>
  );
}

export default function DashboardPage() {
  const { symbol, setSymbol } = useSelectedToken();
  const { ticker, connected } = useBybitTicker(symbol);

  // immediate REST snapshot so the header isn't empty before the WS pushes
  const [seed, setSeed] = useState<any>(null);
  // CoinGecko fundamentals (market cap / supply — not available from Bybit)
  const [cg, setCg] = useState<any>(null);
  useEffect(() => {
    let alive = true;
    setSeed(null);
    setCg(null);
    fetch(`/api/market?symbol=${symbol}`)
      .then((r) => r.json())
      .then((j) => alive && setSeed(j?.ticker ?? null))
      .catch(() => {});
    fetch(`/api/coingecko?base=${symbol.replace(/USDT$/, "")}`)
      .then((r) => r.json())
      .then((j) => alive && setCg(j?.found ? j : null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [symbol]);

  const last = ticker?.lastPrice ?? seed?.last ?? null;
  const changePct =
    ticker?.price24hPcnt != null ? ticker.price24hPcnt * 100 : seed?.changePct ?? null;
  const high = ticker?.highPrice24h ?? seed?.high24h ?? null;
  const low = ticker?.lowPrice24h ?? seed?.low24h ?? null;
  const turnover = ticker?.turnover24h ?? seed?.turnover24h ?? null;
  const volume = ticker?.volume24h ?? seed?.volume24h ?? null;

  const base = symbol.replace(/USDT$/, "");
  const up = (changePct ?? 0) >= 0;
  // 24h range position for the little bar
  const rangePos =
    last != null && high != null && low != null && high > low
      ? Math.min(100, Math.max(0, ((last - low) / (high - low)) * 100))
      : 50;

  return (
    <div className="w-full min-h-screen">
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Left — live token search + trends (real Bybit data) */}
        <div className="lg:col-span-1 h-[640px]">
          <TokenSearch selected={symbol} onSelect={setSymbol} />
        </div>

        {/* Right — live header + TradingView chart */}
        <div className="lg:col-span-3 space-y-6">
          {/* Live header */}
          <div className="backdrop-blur-xl bg-white/5 border border-white/10 rounded-lg p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-11 h-11 rounded-full bg-gradient-to-br from-yellow-400/30 to-green-400/20 flex items-center justify-center">
                  <span className="text-yellow-300 font-bold">{base.slice(0, 3)}</span>
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-white font-bold text-lg">{base}</h1>
                    <span className="text-white/40 text-xs">/USDT</span>
                    <span
                      className={cn(
                        "flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full",
                        connected ? "text-green-400 bg-green-400/10" : "text-white/40 bg-white/10"
                      )}
                    >
                      <span
                        className={cn(
                          "w-1.5 h-1.5 rounded-full",
                          connected ? "bg-green-400 animate-pulse" : "bg-white/40"
                        )}
                      />
                      {connected ? "live · Bybit WS" : "connecting"}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 mt-0.5">
                    <span className="text-3xl font-bold text-white tabular-nums">
                      ${fmt(last)}
                    </span>
                    <span
                      className={cn(
                        "text-sm font-semibold tabular-nums",
                        up ? "text-green-400" : "text-red-400"
                      )}
                    >
                      {up ? "▲" : "▼"} {changePct != null ? Math.abs(changePct).toFixed(2) : "—"}%
                      (24h)
                    </span>
                  </div>
                </div>
              </div>

              {/* Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-8 gap-y-3">
                <Metric label="24h High" value={`$${fmt(high)}`} />
                <Metric label="24h Low" value={`$${fmt(low)}`} />
                <Metric label="24h Volume" value={fmtCompact(volume)} />
                <Metric label="24h Turnover" value={`$${fmtCompact(turnover)}`} />
              </div>
            </div>

            {/* 24h range bar */}
            <div className="mt-4 pt-4 border-t border-white/10">
              <div className="flex justify-between items-center mb-1.5">
                <span className="text-white/60 text-xs tabular-nums">${fmt(low)}</span>
                <span className="text-white/40 text-[10px]">24h Range</span>
                <span className="text-white/60 text-xs tabular-nums">${fmt(high)}</span>
              </div>
              <div className="relative w-full h-1.5 bg-white/10 rounded-full">
                <div
                  className="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-gradient-to-r from-yellow-400 to-green-400 shadow-lg shadow-green-400/30"
                  style={{ left: `calc(${rangePos}% - 6px)` }}
                />
              </div>
            </div>
          </div>

          {/* TradingView chart */}
          <div className="backdrop-blur-xl bg-white/5 border border-white/10 rounded-lg p-3 h-[520px]">
            <TradingViewChart symbol={symbol} />
          </div>

          {/* Fundamentals (CoinGecko) */}
          <div className="backdrop-blur-xl bg-white/5 border border-white/10 rounded-lg p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-white font-semibold text-sm">Fundamentals</h3>
              <span className="text-white/40 text-[11px]">
                {cg
                  ? `via CoinGecko${cg.marketCapRank ? ` · rank #${cg.marketCapRank}` : ""}`
                  : "no listing data"}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
              <Metric label="Market Cap" value={cg ? `$${fmtCompact(cg.marketCap)}` : "—"} />
              <Metric label="FDV" value={cg ? `$${fmtCompact(cg.fdv)}` : "—"} />
              <Metric
                label="Circ. Supply"
                value={cg ? fmtCompact(cg.circulatingSupply) : "—"}
              />
              <Metric label="Total Supply" value={cg ? fmtCompact(cg.totalSupply) : "—"} />
              <Metric
                label="Max Supply"
                value={cg && cg.maxSupply ? fmtCompact(cg.maxSupply) : "∞"}
              />
              <Metric
                label="All-Time High"
                value={cg && cg.ath ? `$${fmt(cg.ath)}` : "—"}
                accent={
                  cg && cg.athChangePct != null
                    ? cg.athChangePct >= 0
                      ? "text-green-400"
                      : "text-red-400"
                    : undefined
                }
              />
            </div>
          </div>
        </div>
      </div>

      {/* Live order-flow analytics */}
      <div className="mt-6">
        <OrderFlowPanel symbol={symbol} />
      </div>
    </div>
  );
}
