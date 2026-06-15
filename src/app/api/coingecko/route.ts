export const dynamic = "force-dynamic";

// CoinGecko free API proxy for the metrics Bybit does NOT provide:
// market cap, FDV, circulating / total / max supply, rank, ATH.
// Bybit base symbol (e.g. "MNT") -> CoinGecko id, via a static map for the common
// tokens and a cached /search fallback for everything else.

const CG_BASE = "https://api.coingecko.com/api/v3";

// Common Bybit base -> CoinGecko id. Covers featured + most high-volume pairs.
const ID_MAP: Record<string, string> = {
  MNT: "mantle",
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
  USDC: "usd-coin",
  USDT: "tether",
  BNB: "binancecoin",
  XRP: "ripple",
  ADA: "cardano",
  DOGE: "dogecoin",
  TRX: "tron",
  LINK: "chainlink",
  AVAX: "avalanche-2",
  DOT: "polkadot",
  TON: "the-open-network",
  SHIB: "shiba-inu",
  LTC: "litecoin",
  BCH: "bitcoin-cash",
  NEAR: "near",
  UNI: "uniswap",
  APT: "aptos",
  ARB: "arbitrum",
  OP: "optimism",
  SUI: "sui",
  SEI: "sei-network",
  INJ: "injective-protocol",
  TIA: "celestia",
  ATOM: "cosmos",
  FIL: "filecoin",
  HBAR: "hedera-hashgraph",
  RENDER: "render-token",
  ENA: "ethena",
  ONDO: "ondo-finance",
  PEPE: "pepe",
  WIF: "dogwifcoin",
  BONK: "bonk",
  JUP: "jupiter-exchange-solana",
  PYTH: "pyth-network",
  LDO: "lido-dao",
  AAVE: "aave",
  MKR: "maker",
  CRV: "curve-dao-token",
  GALA: "gala",
  SAND: "the-sandbox",
  MANA: "decentraland",
  AXS: "axie-infinity",
  GRT: "the-graph",
  ALGO: "algorand",
  XLM: "stellar",
  FET: "fetch-ai",
};

const idCache = new Map<string, string | null>();
const dataCache = new Map<string, { at: number; data: any }>();
const DATA_TTL = 30000;

async function resolveId(base: string): Promise<string | null> {
  const up = base.toUpperCase();
  if (ID_MAP[up]) return ID_MAP[up];
  if (idCache.has(up)) return idCache.get(up)!;
  try {
    const res = await fetch(`${CG_BASE}/search?query=${encodeURIComponent(base)}`, {
      cache: "no-store",
    });
    const json = await res.json();
    const coins = json?.coins ?? [];
    // prefer exact symbol match, else first result
    const exact = coins.find((c: any) => (c.symbol || "").toUpperCase() === up);
    const id = (exact?.id ?? coins[0]?.id ?? null) as string | null;
    idCache.set(up, id);
    return id;
  } catch {
    idCache.set(up, null);
    return null;
  }
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const base = (searchParams.get("base") || "").trim();
    if (!base) return Response.json({ ok: false, error: "base required" }, { status: 200 });

    const id = await resolveId(base);
    if (!id) return Response.json({ ok: true, found: false, base });

    const cached = dataCache.get(id);
    if (cached && Date.now() - cached.at < DATA_TTL) {
      return Response.json({ ok: true, found: true, base, ...cached.data });
    }

    const res = await fetch(
      `${CG_BASE}/coins/markets?vs_currency=usd&ids=${id}&price_change_percentage=24h`,
      { cache: "no-store" }
    );
    if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
    const arr = await res.json();
    const c = Array.isArray(arr) ? arr[0] : null;
    if (!c) return Response.json({ ok: true, found: false, base });

    const data = {
      id,
      image: c.image ?? null,
      marketCap: c.market_cap ?? null,
      marketCapRank: c.market_cap_rank ?? null,
      fdv: c.fully_diluted_valuation ?? null,
      circulatingSupply: c.circulating_supply ?? null,
      totalSupply: c.total_supply ?? null,
      maxSupply: c.max_supply ?? null,
      ath: c.ath ?? null,
      athChangePct: c.ath_change_percentage ?? null,
    };
    dataCache.set(id, { at: Date.now(), data });
    return Response.json({ ok: true, found: true, base, ...data });
  } catch (err: any) {
    return Response.json({ ok: false, error: err?.message ?? "coingecko failed" }, { status: 200 });
  }
}
