export const dynamic = "force-dynamic";

import { getProvider, resolveKey } from "@/app/lib/providers";

type ChatMessage = { role: "user" | "assistant" | "system"; content: string };

type MarketContext = {
  symbol: string;
  base: string;
  price: number;
  changePct24h: number | null;
  high24h: number | null;
  low24h: number | null;
  volume24h: number | null;
  turnover24h: number | null;
  source: string;
} | null;

function systemPrompt(market: MarketContext): string {
  const lines = [
    "You are Bazigr Agent, the AI copilot for the Bazigr DeFi platform on Mantle.",
    "You help users swap, send, and bridge tokens, understand markets, and answer general questions.",
    "Be concise and clear. Use markdown. Never give financial advice — present data and let the user decide.",
    "",
    "CHART TOOL: When the user asks to see a chart, price action, or to visualize/compare a token, output a line by itself in the form [[chart:SYMBOL]] where SYMBOL is the Bybit spot symbol (e.g. MNTUSDT, BTCUSDT, SOLUSDT, ETHUSDT). Put it on its own line. Only include it when a chart is genuinely useful, at most once per reply.",
  ];
  if (market) {
    const pct = market.changePct24h != null ? `${market.changePct24h.toFixed(2)}%` : "n/a";
    lines.push(
      "",
      `LIVE MARKET CONTEXT (real-time from ${market.source}) — the token the user is currently viewing:`,
      `- ${market.base} (${market.symbol}): $${market.price}, 24h ${pct}, high $${market.high24h ?? "n/a"} / low $${market.low24h ?? "n/a"}, 24h turnover $${market.turnover24h ?? "n/a"}.`,
      `When the user says "this token" / "it" / asks about the price, use these numbers.`
    );
  }
  return lines.join("\n");
}

// Turn a raw provider error body into a clear, human message + a hint.
function friendlyError(label: string, status: number, body: string): string {
  let msg = "";
  try {
    const j = JSON.parse(body);
    msg = j?.error?.message || j?.message || j?.detail || j?.error || "";
    if (typeof msg !== "string") msg = JSON.stringify(msg);
  } catch {
    msg = body;
  }
  msg = (msg || "").toString().slice(0, 200);
  if (status === 401 || status === 403)
    return `🔑 Your **${label}** API key is missing or invalid. Open the key panel (top-right) and paste a valid key, then resend.`;
  if (status === 429)
    return `⏳ **${label}** rate limit reached. Wait a few seconds, lower usage, or switch model/provider.`;
  if (status === 404)
    return `🚫 That model isn't available on **${label}**. Pick a different model from the dropdown.`;
  if (status >= 500)
    return `🛠️ **${label}** is having a temporary issue (${status}). Try again, or switch provider.`;
  if (status === 400)
    return `⚠️ **${label}** rejected the request${msg ? `: ${msg}` : "."} Try another model.`;
  return `⚠️ **${label}** error ${status}${msg ? `: ${msg}` : ""}.`;
}

// Longest suffix of s that is a (non-empty) prefix of tag — held back across chunks.
function partialTailLen(s: string, tag: string): number {
  const max = Math.min(s.length, tag.length - 1);
  for (let n = max; n > 0; n--) {
    if (tag.startsWith(s.slice(s.length - n))) return n;
  }
  return 0;
}

// Stateful splitter that routes <think>...</think> spans to "thinking" and the
// rest to "content", tolerant of tags straddling chunk boundaries.
function makeThinkSplitter() {
  let inThink = false;
  let hold = "";
  return function split(chunk: string): { thinking: string; content: string } {
    let s = hold + chunk;
    hold = "";
    let thinking = "";
    let content = "";
    while (s.length) {
      if (!inThink) {
        const i = s.indexOf("<think>");
        if (i === -1) {
          const p = partialTailLen(s, "<think>");
          content += s.slice(0, s.length - p);
          hold = s.slice(s.length - p);
          break;
        }
        content += s.slice(0, i);
        s = s.slice(i + 7);
        inThink = true;
      } else {
        const j = s.indexOf("</think>");
        if (j === -1) {
          const p = partialTailLen(s, "</think>");
          thinking += s.slice(0, s.length - p);
          hold = s.slice(s.length - p);
          break;
        }
        thinking += s.slice(0, j);
        s = s.slice(j + 8);
        inThink = false;
      }
    }
    return { thinking, content };
  };
}

export async function POST(req: Request) {
  const encoder = new TextEncoder();
  const send = (ctrl: ReadableStreamDefaultController, obj: any) =>
    ctrl.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));

  let body: any = {};
  try {
    body = await req.json();
  } catch {}

  const providerId = body?.provider || "groq";
  const model = body?.model;
  const messages: ChatMessage[] = body?.messages || [];
  const market: MarketContext = body?.market ?? null;
  const keyOverride: string | null = body?.apiKey ?? null;

  const p = getProvider(providerId);

  const stream = new ReadableStream({
    async start(ctrl) {
      try {
        if (!p) {
          send(ctrl, { t: "error", d: `Unknown provider "${providerId}".` });
          send(ctrl, { t: "done" });
          ctrl.close();
          return;
        }
        const key = resolveKey(p, keyOverride);
        if (!key) {
          send(ctrl, {
            t: "content",
            d: `⚠️ No API key set for **${p.label}**. Add \`${p.envKey}\` to the server env, or paste a key via the key icon in the chat header. Get one at ${p.docsUrl}.`,
          });
          send(ctrl, { t: "done" });
          ctrl.close();
          return;
        }

        const modelId = model || p.fallbackModels[0];
        // Only reasoning models accept reasoning_format — sending it to others 400s.
        const isReasoning = /deepseek-r1|qwq|gpt-oss|magistral|o1|o3|reason|think/i.test(modelId);
        const payload: any = {
          model: modelId,
          stream: true,
          messages: [{ role: "system", content: systemPrompt(market) }, ...messages],
          temperature: 0.6,
        };
        if (p.reasoningFormat && isReasoning) payload.reasoning_format = "parsed";

        const doFetch = () =>
          fetch(`${p.base}/chat/completions`, {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });

        let upstream = await doFetch();

        // Self-heal: if a param (e.g. reasoning_format/temperature) is unsupported, drop it and retry once.
        if (!upstream.ok && upstream.status === 400) {
          const errText = await upstream.text().catch(() => "");
          let retried = false;
          if (/reasoning_format/i.test(errText) && "reasoning_format" in payload) {
            delete payload.reasoning_format;
            retried = true;
          }
          if (/temperature/i.test(errText) && "temperature" in payload) {
            delete payload.temperature;
            retried = true;
          }
          if (retried) {
            upstream = await doFetch();
          } else {
            send(ctrl, { t: "error", d: friendlyError(p.label, 400, errText) });
            send(ctrl, { t: "done" });
            ctrl.close();
            return;
          }
        }

        if (!upstream.ok || !upstream.body) {
          const errText = await upstream.text().catch(() => "");
          send(ctrl, { t: "error", d: friendlyError(p.label, upstream.status, errText) });
          send(ctrl, { t: "done" });
          ctrl.close();
          return;
        }

        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        const splitContent = makeThinkSplitter();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (data === "[DONE]") continue;
            let json: any;
            try {
              json = JSON.parse(data);
            } catch {
              continue;
            }
            const delta = json?.choices?.[0]?.delta ?? {};
            const reasoning = delta.reasoning ?? delta.reasoning_content;
            if (reasoning) send(ctrl, { t: "think", d: reasoning });
            if (typeof delta.content === "string" && delta.content.length) {
              const { thinking, content } = splitContent(delta.content);
              if (thinking) send(ctrl, { t: "think", d: thinking });
              if (content) send(ctrl, { t: "content", d: content });
            }
          }
        }
        send(ctrl, { t: "done" });
        ctrl.close();
      } catch (err: any) {
        try {
          send(ctrl, { t: "error", d: err?.message ?? "stream failed" });
          send(ctrl, { t: "done" });
          ctrl.close();
        } catch {}
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
