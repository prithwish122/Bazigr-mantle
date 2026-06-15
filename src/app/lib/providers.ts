// Unified registry for the chat providers. All four expose an OpenAI-compatible
// surface (/chat/completions + /models), so one streaming implementation serves
// them all — only base URL, key, and a few quirks differ.

export type ProviderId = "groq" | "mistral" | "nvidia" | "gemini";

export type ProviderConfig = {
  id: ProviderId;
  label: string;
  base: string; // OpenAI-compatible base URL
  envKey: string; // server env var holding the API key
  // sensible fallback models if the live /models call is unavailable
  fallbackModels: string[];
  // Groq can return reasoning as a separate field when asked
  reasoningFormat?: boolean;
  // Gemini's /models returns ids prefixed with "models/"
  stripModelPrefix?: boolean;
  docsUrl: string;
};

export const PROVIDERS: Record<ProviderId, ProviderConfig> = {
  groq: {
    id: "groq",
    label: "Groq",
    base: "https://api.groq.com/openai/v1",
    envKey: "GROQ_API_KEY",
    reasoningFormat: true,
    fallbackModels: [
      "llama-3.3-70b-versatile",
      "openai/gpt-oss-20b",
      "openai/gpt-oss-120b",
      "deepseek-r1-distill-llama-70b",
      "qwen-qwq-32b",
      "llama-3.1-8b-instant",
    ],
    docsUrl: "https://console.groq.com/keys",
  },
  mistral: {
    id: "mistral",
    label: "Mistral",
    base: "https://api.mistral.ai/v1",
    envKey: "MISTRAL_API_KEY",
    fallbackModels: [
      "mistral-large-latest",
      "magistral-medium-latest",
      "magistral-small-latest",
      "mistral-small-latest",
    ],
    docsUrl: "https://console.mistral.ai/api-keys",
  },
  nvidia: {
    id: "nvidia",
    label: "NVIDIA",
    base: "https://integrate.api.nvidia.com/v1",
    envKey: "NVIDIA_API_KEY",
    fallbackModels: [
      "deepseek-ai/deepseek-r1",
      "meta/llama-3.3-70b-instruct",
      "qwen/qwen2.5-coder-32b-instruct",
      "nvidia/llama-3.1-nemotron-70b-instruct",
    ],
    docsUrl: "https://build.nvidia.com",
  },
  gemini: {
    id: "gemini",
    label: "Gemini",
    base: "https://generativelanguage.googleapis.com/v1beta/openai",
    envKey: "GEMINI_API_KEY",
    stripModelPrefix: true,
    fallbackModels: [
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "gemini-2.0-flash",
      "gemini-2.0-flash-lite",
    ],
    docsUrl: "https://aistudio.google.com/apikey",
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

export function getProvider(id: string): ProviderConfig | null {
  return (PROVIDERS as Record<string, ProviderConfig>)[id] ?? null;
}

// Resolve the API key: client override (header/body) wins, else server env.
export function resolveKey(p: ProviderConfig, override?: string | null): string | null {
  if (override && override.trim()) return override.trim();
  return process.env[p.envKey] || null;
}
