export const dynamic = "force-dynamic";

// Real Bybit V5 public market data proxy (no API key required for market data).
// Used by the dashboard token search + trends. Proxied server-side to avoid CORS
// and to keep a short server cache so the live demo stays snappy.

const BYBIT_BASE = "https://api.bybit.com";

type Ticker = {
  symbol: string;
  lastPrice: string;
  prevPrice24h: string;
  price24hPcnt: string;
  highPrice24h: string;
  lowPrice24h: string;
  turnover24h: string;
  volume24h: string;
};

type TrimmedTicker = {
  symbol: string;
  base: string;
  last: number;
  changePct: number;
  high24h: number;
  low24h: number;
  turnover24h: number;
  volume24h: number;
};

// tiny in-memory cache so rapid keystrokes don't hammer Bybit
let cache: { at: number; data: TrimmedTicker[] } | null = null;
const CACHE_MS = 8000;

function trim(t: Ticker): TrimmedTicker {
  return {
    symbol: t.symbol,
    base: t.symbol.replace(/USDT$/, ""),
    last: Number(t.lastPrice),
    changePct: Number(t.price24hPcnt) * 100,
    high24h: Number(t.highPrice24h),
    low24h: Number(t.lowPrice24h),
    turnover24h: Number(t.turnover24h),
    volume24h: Number(t.volume24h),
  };
}

async function fetchAllUsdt(): Promise<TrimmedTicker[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  const res = await fetch(`${BYBIT_BASE}/v5/market/tickers?category=spot`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Bybit ${res.status}`);
  const json = await res.json();
  const list: Ticker[] = json?.result?.list ?? [];
  const data = list
    .filter((t) => t.symbol.endsWith("USDT") && Number(t.turnover24h) > 0)
    .map(trim);
  cache = { at: Date.now(), data };
  return data;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const symbol = searchParams.get("symbol");
    const all = await fetchAllUsdt();

    // Single symbol lookup (fast path for selected token header)
    if (symbol) {
      const one = all.find((t) => t.symbol === symbol.toUpperCase());
      return Response.json({ ok: true, ticker: one ?? null });
    }

    const q = (searchParams.get("q") || "").trim().toUpperCase();

    // Search results
    const searched = q
      ? all.filter((t) => t.symbol.includes(q) || t.base.includes(q)).slice(0, 30)
      : [];

    // Trends: top gainers + top by turnover (real 24h data)
    const gainers = [...all].sort((a, b) => b.changePct - a.changePct).slice(0, 6);
    const losers = [...all].sort((a, b) => a.changePct - b.changePct).slice(0, 6);
    const topVolume = [...all].sort((a, b) => b.turnover24h - a.turnover24h).slice(0, 6);

    // A small curated default list (MNT first — it's the Mantle token on Bybit)
    const featuredSymbols = ["MNTUSDT", "BTCUSDT", "ETHUSDT", "SOLUSDT", "USDCUSDT"];
    const featured = featuredSymbols
      .map((s) => all.find((t) => t.symbol === s))
      .filter(Boolean) as TrimmedTicker[];

    return Response.json({
      ok: true,
      count: all.length,
      featured,
      searched,
      trends: { gainers, losers, topVolume },
    });
  } catch (err: any) {
    return Response.json(
      { ok: false, error: err?.message ?? "market fetch failed" },
      { status: 200 }
    );
  }
}
