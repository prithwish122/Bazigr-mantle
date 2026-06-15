export const dynamic = "force-dynamic";

// Live order-flow analytics from real Bybit spot trades.
// Pulls the most recent trades, buckets them by USD notional into
// Large / Medium / Small, and derives buy/sell volume, net inflow,
// a segmented net-inflow series, and a cumulative net-inflow curve.

const BYBIT_BASE = "https://api.bybit.com";

const LARGE_USD = 10_000;
const MEDIUM_USD = 1_000;

type Trade = { price: number; size: number; side: "Buy" | "Sell"; time: number };

type Bucket = {
  buyVol: number;
  sellVol: number;
  buyCount: number;
  sellCount: number;
};

const emptyBucket = (): Bucket => ({ buyVol: 0, sellVol: 0, buyCount: 0, sellCount: 0 });

let cache: { at: number; key: string; data: any } | null = null;
const CACHE_MS = 6000;

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const symbol = (searchParams.get("symbol") || "BTCUSDT").toUpperCase();

    if (cache && cache.key === symbol && Date.now() - cache.at < CACHE_MS) {
      return Response.json(cache.data);
    }

    const res = await fetch(
      `${BYBIT_BASE}/v5/market/recent-trade?category=spot&symbol=${symbol}&limit=1000`,
      { cache: "no-store" }
    );
    if (!res.ok) throw new Error(`Bybit ${res.status}`);
    const json = await res.json();
    const raw: any[] = json?.result?.list ?? [];

    // ascending by time
    const trades: Trade[] = raw
      .map((t) => ({
        price: Number(t.price),
        size: Number(t.size),
        side: t.side as "Buy" | "Sell",
        time: Number(t.time),
      }))
      .filter((t) => Number.isFinite(t.price) && Number.isFinite(t.size))
      .sort((a, b) => a.time - b.time);

    if (trades.length === 0) {
      return Response.json({ ok: true, symbol, base: symbol.replace(/USDT$/, ""), empty: true });
    }

    const buckets: Record<"large" | "medium" | "small", Bucket> = {
      large: emptyBucket(),
      medium: emptyBucket(),
      small: emptyBucket(),
    };

    const tier = (notional: number) =>
      notional >= LARGE_USD ? "large" : notional >= MEDIUM_USD ? "medium" : "small";

    for (const t of trades) {
      const notional = t.price * t.size;
      const b = buckets[tier(notional)];
      if (t.side === "Buy") {
        b.buyVol += t.size;
        b.buyCount += 1;
      } else {
        b.sellVol += t.size;
        b.sellCount += 1;
      }
    }

    const minT = trades[0].time;
    const maxT = trades[trades.length - 1].time;
    const span = Math.max(1, maxT - minT);

    // 5 segments: large net inflow per segment (base units)
    const SEGMENTS = 5;
    const seg = Array.from({ length: SEGMENTS }, () => 0);
    for (const t of trades) {
      const notional = t.price * t.size;
      if (notional < LARGE_USD) continue;
      let idx = Math.floor(((t.time - minT) / span) * SEGMENTS);
      if (idx >= SEGMENTS) idx = SEGMENTS - 1;
      seg[idx] += t.side === "Buy" ? t.size : -t.size;
    }
    const segments = seg.map((v, i) => ({ label: `S${i + 1}`, value: v }));

    // cumulative large net inflow curve, sampled to ~60 points
    const POINTS = 60;
    const series: { t: string; value: number }[] = [];
    let cum = 0;
    let nextSample = 0;
    const step = trades.length / POINTS;
    trades.forEach((t, i) => {
      const notional = t.price * t.size;
      if (notional >= LARGE_USD) cum += t.side === "Buy" ? t.size : -t.size;
      if (i >= nextSample || i === trades.length - 1) {
        const d = new Date(t.time);
        const hh = String(d.getUTCHours()).padStart(2, "0");
        const mm = String(d.getUTCMinutes()).padStart(2, "0");
        series.push({ t: `${hh}:${mm}`, value: Number(cum.toFixed(6)) });
        nextSample += step;
      }
    });

    const rowOf = (name: string, b: Bucket) => ({
      name,
      buyVol: b.buyVol,
      sellVol: b.sellVol,
      buyCount: b.buyCount,
      sellCount: b.sellCount,
      inflow: b.buyVol - b.sellVol,
    });

    const rows = [
      rowOf("Large", buckets.large),
      rowOf("Medium", buckets.medium),
      rowOf("Small", buckets.small),
    ];
    const total = rows.reduce(
      (acc, r) => ({
        buyVol: acc.buyVol + r.buyVol,
        sellVol: acc.sellVol + r.sellVol,
        inflow: acc.inflow + r.inflow,
      }),
      { buyVol: 0, sellVol: 0, inflow: 0 }
    );

    const largeNetInflow = buckets.large.buyVol - buckets.large.sellVol;

    const data = {
      ok: true,
      symbol,
      base: symbol.replace(/USDT$/, ""),
      tradeCount: trades.length,
      windowMs: span,
      lastPrice: trades[trades.length - 1].price,
      thresholds: { largeUsd: LARGE_USD, mediumUsd: MEDIUM_USD },
      segments,
      segmentsTotal: seg.reduce((a, b) => a + b, 0),
      series,
      cumulativeLarge: largeNetInflow,
      rows,
      total,
    };

    cache = { at: Date.now(), key: symbol, data };
    return Response.json(data);
  } catch (err: any) {
    return Response.json({ ok: false, error: err?.message ?? "orderflow failed" }, { status: 200 });
  }
}
