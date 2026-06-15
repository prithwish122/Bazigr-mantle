"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, TrendingUp, TrendingDown, BarChart3, Loader2 } from "lucide-react";
import { cn } from "@/app/lib/utils";

type Ticker = {
  symbol: string;
  base: string;
  last: number;
  changePct: number;
  high24h: number;
  low24h: number;
  turnover24h: number;
  volume24h: number;
};

type MarketResponse = {
  ok: boolean;
  count?: number;
  featured?: Ticker[];
  searched?: Ticker[];
  trends?: { gainers: Ticker[]; losers: Ticker[]; topVolume: Ticker[] };
};

function fmtPrice(n: number) {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(4);
  return n.toPrecision(4);
}

function fmtCompact(n: number) {
  if (!Number.isFinite(n)) return "—";
  return Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
}

function Row({
  t,
  active,
  onSelect,
}: {
  t: Ticker;
  active: boolean;
  onSelect: (s: string) => void;
}) {
  const up = t.changePct >= 0;
  return (
    <button
      onClick={() => onSelect(t.symbol)}
      className={cn(
        "w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg transition-all text-left",
        active ? "bg-white/15 ring-1 ring-white/20" : "hover:bg-white/10"
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-white font-semibold text-sm">{t.base}</span>
          <span className="text-white/40 text-[10px]">/USDT</span>
        </div>
        <div className="text-white/40 text-[10px]">Vol ${fmtCompact(t.turnover24h)}</div>
      </div>
      <div className="text-right shrink-0">
        <div className="text-white text-sm font-medium tabular-nums">${fmtPrice(t.last)}</div>
        <div
          className={cn(
            "text-[11px] font-semibold tabular-nums",
            up ? "text-green-400" : "text-red-400"
          )}
        >
          {up ? "▲" : "▼"} {Math.abs(t.changePct).toFixed(2)}%
        </div>
      </div>
    </button>
  );
}

export function TokenSearch({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (symbol: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [data, setData] = useState<MarketResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"gainers" | "topVolume" | "losers">("topVolume");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // initial + periodic refresh of featured/trends
  const load = async (q: string) => {
    try {
      const res = await fetch(`/api/market${q ? `?q=${encodeURIComponent(q)}` : ""}`);
      const json: MarketResponse = await res.json();
      setData((prev) => (prev && q ? { ...prev, searched: json.searched } : json));
    } catch {
      /* keep last good data */
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load("");
    const id = setInterval(() => load(""), 15000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!query.trim()) {
      setData((prev) => (prev ? { ...prev, searched: [] } : prev));
      return;
    }
    debounceRef.current = setTimeout(() => load(query.trim()), 250);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  const searching = query.trim().length > 0;
  const trendList = useMemo(() => data?.trends?.[tab] ?? [], [data, tab]);

  const tabs: { key: typeof tab; label: string; icon: any }[] = [
    { key: "topVolume", label: "Top Volume", icon: BarChart3 },
    { key: "gainers", label: "Gainers", icon: TrendingUp },
    { key: "losers", label: "Losers", icon: TrendingDown },
  ];

  return (
    <div className="backdrop-blur-xl bg-white/5 border border-white/10 rounded-lg p-4 flex flex-col h-full">
      {/* Search */}
      <div className="relative mb-3">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search token (BTC, MNT, SOL…)"
          className="w-full bg-white/5 border border-white/10 rounded-lg pl-9 pr-9 py-2.5 text-sm text-white placeholder:text-white/30 focus:outline-none focus:ring-1 focus:ring-white/30"
        />
        {loading && (
          <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40 animate-spin" />
        )}
      </div>

      {/* Live badge */}
      <div className="flex items-center justify-between mb-2 px-1">
        <span className="text-white/50 text-[11px]">
          {searching ? "Search results" : "Live markets · Bybit"}
        </span>
        <span className="flex items-center gap-1.5 text-[11px] text-green-400">
          <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" /> live
        </span>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto -mx-1 px-1 space-y-1">
        {searching ? (
          (data?.searched ?? []).length > 0 ? (
            (data?.searched ?? []).map((t) => (
              <Row key={t.symbol} t={t} active={t.symbol === selected} onSelect={onSelect} />
            ))
          ) : (
            <p className="text-white/40 text-sm text-center py-8">No matches</p>
          )
        ) : (
          <>
            {/* Featured */}
            {(data?.featured ?? []).length > 0 && (
              <>
                <p className="text-white/40 text-[10px] uppercase tracking-wide px-2 pt-1 pb-1">
                  Featured
                </p>
                {(data?.featured ?? []).map((t) => (
                  <Row key={t.symbol} t={t} active={t.symbol === selected} onSelect={onSelect} />
                ))}
              </>
            )}

            {/* Trends tabs */}
            <div className="flex gap-1 mt-3 mb-1 px-1">
              {tabs.map((tb) => (
                <button
                  key={tb.key}
                  onClick={() => setTab(tb.key)}
                  className={cn(
                    "flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-all",
                    tab === tb.key ? "bg-white/15 text-white" : "text-white/50 hover:text-white"
                  )}
                >
                  <tb.icon className="w-3 h-3" />
                  {tb.label}
                </button>
              ))}
            </div>
            {trendList.map((t) => (
              <Row key={t.symbol} t={t} active={t.symbol === selected} onSelect={onSelect} />
            ))}
          </>
        )}
      </div>
    </div>
  );
}
