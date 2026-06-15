export const dynamic = "force-dynamic";

import { getProvider, resolveKey } from "@/app/lib/providers";

// Live model list for a provider via its OpenAI-compatible /models endpoint.
// Falls back to the curated static list when no key is set or the call fails,
// so the model dropdown is always populated.

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const providerId = searchParams.get("provider") || "";
  const keyOverride = searchParams.get("key");
  const p = getProvider(providerId);
  if (!p) return Response.json({ ok: false, error: "unknown provider" }, { status: 200 });

  const key = resolveKey(p, keyOverride);
  const hasKey = !!key;
  // where the key came from, for clearer UI status
  const keySource = keyOverride && keyOverride.trim() ? "user" : hasKey ? "server" : "none";

  if (!key) {
    return Response.json({
      ok: true,
      provider: p.id,
      hasKey,
      keyValid: null,
      keySource,
      source: "fallback",
      models: p.fallbackModels,
    });
  }

  try {
    const res = await fetch(`${p.base}/models`, {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
    });
    if (!res.ok) {
      // auth failures => key is present but invalid/unauthorized
      const keyValid = res.status === 401 || res.status === 403 ? false : null;
      return Response.json({
        ok: true,
        provider: p.id,
        hasKey,
        keyValid,
        keySource,
        source: "fallback",
        error: `models ${res.status}`,
        models: p.fallbackModels,
      });
    }
    const json = await res.json();
    let ids: string[] = (json?.data ?? [])
      .map((m: any) => m?.id)
      .filter(Boolean);
    if (p.stripModelPrefix) ids = ids.map((id) => id.replace(/^models\//, ""));

    // Prefer chat-capable models; drop obvious non-chat ids (embeddings, tts, etc.)
    ids = ids.filter(
      (id) => !/embed|whisper|tts|moderation|vision-only|rerank|guard/i.test(id)
    );
    ids = Array.from(new Set(ids));

    // Surface the curated good models first, then the rest alphabetically.
    const set = new Set(ids);
    const preferred = p.fallbackModels.filter((m) => set.has(m));
    const rest = ids.filter((id) => !p.fallbackModels.includes(id)).sort();
    ids = [...preferred, ...rest];

    if (ids.length === 0) ids = p.fallbackModels;
    return Response.json({
      ok: true,
      provider: p.id,
      hasKey,
      keyValid: true,
      keySource,
      source: "live",
      models: ids,
    });
  } catch (err: any) {
    // network/other error — can't confirm validity either way
    return Response.json({
      ok: true,
      provider: p.id,
      hasKey,
      keyValid: null,
      keySource,
      source: "fallback",
      error: err?.message ?? "models fetch failed",
      models: p.fallbackModels,
    });
  }
}
