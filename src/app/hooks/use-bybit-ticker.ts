"use client";

import { useEffect, useRef, useState } from "react";

// Live ticker over Bybit's public spot WebSocket stream (real-time, no key needed).
// Spot tickers push a full `snapshot` then partial `delta` updates — we merge deltas
// onto the last snapshot so every field stays populated.

export type LiveTicker = {
  symbol: string;
  lastPrice: number | null;
  price24hPcnt: number | null; // fraction (0.06 = +6%)
  highPrice24h: number | null;
  lowPrice24h: number | null;
  volume24h: number | null;
  turnover24h: number | null;
  prevPrice24h: number | null;
};

const WS_URL = "wss://stream.bybit.com/v5/public/spot";

function num(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function useBybitTicker(symbol: string) {
  const [ticker, setTicker] = useState<LiveTicker | null>(null);
  const [connected, setConnected] = useState(false);
  const rawRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (!symbol) return;
    let ws: WebSocket | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closedByUs = false;
    rawRef.current = {};
    setTicker(null);

    const topic = `tickers.${symbol.toUpperCase()}`;

    const connect = () => {
      try {
        ws = new WebSocket(WS_URL);
      } catch {
        return;
      }

      ws.onopen = () => {
        setConnected(true);
        ws?.send(JSON.stringify({ op: "subscribe", args: [topic] }));
        pingTimer = setInterval(() => {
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
        if (msg?.topic !== topic || !msg?.data) return;
        // merge delta onto last raw snapshot
        rawRef.current = { ...rawRef.current, ...msg.data };
        const d = rawRef.current;
        setTicker({
          symbol: d.symbol ?? symbol.toUpperCase(),
          lastPrice: num(d.lastPrice),
          price24hPcnt: num(d.price24hPcnt),
          highPrice24h: num(d.highPrice24h),
          lowPrice24h: num(d.lowPrice24h),
          volume24h: num(d.volume24h),
          turnover24h: num(d.turnover24h),
          prevPrice24h: num(d.prevPrice24h),
        });
      };

      ws.onclose = () => {
        setConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (!closedByUs) reconnectTimer = setTimeout(connect, 2000);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closedByUs = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {}
    };
  }, [symbol]);

  return { ticker, connected };
}
