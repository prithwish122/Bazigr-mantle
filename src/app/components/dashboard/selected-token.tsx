"use client";

import { createContext, useContext, useEffect, useState } from "react";

// Shares the currently-selected market symbol across the dashboard routes
// (price dashboard <-> AI agent), persisted to localStorage so the agent
// stays aware of what the user is looking at.

type Ctx = { symbol: string; setSymbol: (s: string) => void };

const SelectedTokenContext = createContext<Ctx>({ symbol: "MNTUSDT", setSymbol: () => {} });

const STORAGE_KEY = "bazigr:selectedSymbol";

export function SelectedTokenProvider({ children }: { children: React.ReactNode }) {
  const [symbol, setSymbolState] = useState("MNTUSDT");

  // hydrate from storage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) setSymbolState(saved);
    } catch {}
  }, []);

  // keep tabs/pages in sync if symbol changes elsewhere
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) setSymbolState(e.newValue);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setSymbol = (s: string) => {
    const up = s.toUpperCase();
    setSymbolState(up);
    try {
      localStorage.setItem(STORAGE_KEY, up);
    } catch {}
  };

  return (
    <SelectedTokenContext.Provider value={{ symbol, setSymbol }}>
      {children}
    </SelectedTokenContext.Provider>
  );
}

export function useSelectedToken() {
  return useContext(SelectedTokenContext);
}
