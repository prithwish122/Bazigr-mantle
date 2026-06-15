"use client";

import { useEffect, useRef, useState } from "react";

// Live order-flow aggregator. Seeds from /api/orderflow (recent REST trades) then
// accumulates Bybit's public trade WebSocket in real time, bucketing trades by USD
// notional into Large / Medium / Small and tracking a cumulative large net-inflow curve.

const WS_URL = "wss://stream.bybit.com/v5/public/spot";
const LARGE_USD = 10_000;
const MEDIUM_USD = 1_000;
const MAX_POINTS = 80;

type Bucket = { buyVol: number; sellVol: number; buyCount: number; sellCount: number };
export type Row = Bucket & { name: string; inflow: number };
export type FlowPoint = { t: string; value: number };

export type OrderFlow = {
  rows: Row[];
  total: { buyVol: number; sellVol: number; inflow: number };
  series: FlowPoint[];
  cumulativeLarge: number;
  tradeCount: number;
  base: string;
  connected: boolean;
};

const mk = (): Bucket => ({ buyVol: 0, sellVol: 0, buyCount: 0, sellCount: 0 });
const tier = (n: number) => (n >= LARGE_USD ? "large" : n >= MEDIUM_USD ? "medium" : "small");

function hhmm(ms: number) {
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

export function useOrderFlow(symbol: string) {
  const [flow, setFlow] = useState<OrderFlow | null>(null);

  // mutable accumulators (avoid re-render per trade)
  const buckets = useRef<Record<"large" | "medium" | "small", Bucket>>({
    large: mk(),
    medium: mk(),
    small: mk(),
  });
  const cumLarge = useRef(0);
  const series = useRef<FlowPoint[]>([]);
  const tradeCount = useRef(0);
  const connected = useRef(false);

  useEffect(() => {
    if (!symbol) return;
    const base = symbol.replace(/USDT$/, "");
    let ws: WebSocket | null = null;
    let ping: ReturnType<typeof setInterval> | null = null;
    let flush: ReturnType<typeof setInterval> | null = null;
    let reconnect: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    // reset
    buckets.current = { large: mk(), medium: mk(), small: mk() };
    cumLarge.current = 0;
    series.current = [];
    tradeCount.current = 0;
    connected.current = false;
    setFlow(null);

    const snapshot = (): OrderFlow => {
      const b = buckets.current;
      const rowOf = (name: string, x: Bucket): Row => ({ name, ...x, inflow: x.buyVol - x.sellVol });
      const rows = [rowOf("Large", b.large), rowOf("Medium", b.medium), rowOf("Small", b.small)];
      const total = rows.reduce(
        (a, r) => ({ buyVol: a.buyVol + r.buyVol, sellVol: a.sellVol + r.sellVol, inflow: a.inflow + r.inflow }),
        { buyVol: 0, sellVol: 0, inflow: 0 }
      );
      return {
        rows,
        total,
        series: series.current.slice(),
        cumulativeLarge: cumLarge.current,
        tradeCount: tradeCount.current,
        base,
        connected: connected.current,
      };
    };

    const ingest = (price: number, size: number, side: "Buy" | "Sell", time: number) => {
      if (!Number.isFinite(price) || !Number.isFinite(size)) return;
      const b = buckets.current[tier(price * size)];
      if (side === "Buy") {
        b.buyVol += size;
        b.buyCount += 1;
      } else {
        b.sellVol += size;
        b.sellCount += 1;
      }
      if (price * size >= LARGE_USD) cumLarge.current += side === "Buy" ? size : -size;
      tradeCount.current += 1;
    };

    // 1) seed from REST so the panel is populated instantly
    fetch(`/api/orderflow?symbol=${symbol}`)
      .then((r) => r.json())
      .then((d) => {
        if (closed || !d?.ok || d.empty) return;
        for (const r of d.rows ?? []) {
          const key = (r.name as string).toLowerCase() as "large" | "medium" | "small";
          if (buckets.current[key]) {
            buckets.current[key].buyVol += r.buyVol;
            buckets.current[key].sellVol += r.sellVol;
            buckets.current[key].buyCount += r.buyCount;
            buckets.current[key].sellCount += r.sellCount;
          }
        }
        cumLarge.current = d.cumulativeLarge ?? 0;
        if (Array.isArray(d.series)) series.current = d.series.slice(-MAX_POINTS);
        tradeCount.current = d.tradeCount ?? 0;
        setFlow(snapshot());
      })
      .catch(() => {});

    // 2) live WebSocket trade stream
    const connect = () => {
      try {
        ws = new WebSocket(WS_URL);
      } catch {
        return;
      }
      ws.onopen = () => {
        connected.current = true;
        ws?.send(JSON.stringify({ op: "subscribe", args: [`publicTrade.${symbol.toUpperCase()}`] }));
        ping = setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: "ping" }));
        }, 18000);
      };
      ws.onmessage = (ev) => {
        let msg: any;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (!msg?.topic?.startsWith("publicTrade.") || !Array.isArray(msg.data)) return;
        for (const t of msg.data) {
          ingest(Number(t.p), Number(t.v), t.S as "Buy" | "Sell", Number(t.T));
        }
      };
      ws.onclose = () => {
        connected.current = false;
        if (ping) clearInterval(ping);
        if (!closed) reconnect = setTimeout(connect, 2000);
      };
      ws.onerror = () => ws?.close();
    };
    connect();

    // 3) flush accumulators to React state once per second + push a curve point
    flush = setInterval(() => {
      const last = series.current[series.current.length - 1];
      const point = { t: hhmm(Date.now()), value: Number(cumLarge.current.toFixed(6)) };
      if (!last || last.value !== point.value || last.t !== point.t) {
        series.current = [...series.current, point].slice(-MAX_POINTS);
      }
      setFlow(snapshot());
    }, 1000);

    return () => {
      closed = true;
      if (ping) clearInterval(ping);
      if (flush) clearInterval(flush);
      if (reconnect) clearTimeout(reconnect);
      try {
        ws?.close();
      } catch {}
    };
  }, [symbol]);

  return flow;
}
