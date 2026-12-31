/**
 * Provider adapters: translate an OpenAI-compatible chat request to each
 * provider's wire format and parse the response back.
 *
 * Providers:
 *   openai, openrouter — native OpenAI shape
 *   gemini             — Google's OpenAI-compatible endpoint
 *   anthropic          — native /v1/messages shape, mapped back
 *
 * A `fetchImpl` parameter keeps the engine fully unit-testable.
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
}

export interface UpstreamResult {
  ok: boolean;
  status: number;
  content?: string;
  finishReason?: string;
  usage?: { promptTokens: number; completionTokens: number };
  upstreamRequestId?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface UpstreamCall {
  url: string;
  headers: Record<string, string>;
  body: string;
}

const TIMEOUT_MS = 30_000;

function openAiCompatibleBody(req: ChatCompletionRequest): string {
  return JSON.stringify({
    model: req.model,
    messages: req.messages,
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.max_tokens !== undefined ? { max_tokens: req.max_tokens } : {}),
  });
}

function buildFor(provider: string, apiKey: string, req: ChatCompletionRequest): UpstreamCall {
  switch (provider) {
    case "openai":
      return {
        url: "https://api.openai.com/v1/chat/completions",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: openAiCompatibleBody(req),
      };
    case "openrouter":
      return {
        url: "https://openrouter.ai/api/v1/chat/completions",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: openAiCompatibleBody(req),
      };
    case "gemini":
      // Google's OpenAI-compatible endpoint — same shape, Bearer auth.
      return {
        url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: openAiCompatibleBody(req),
      };
    case "anthropic": {
      // Native messages API, mapped into OpenAI-compatible request fields.
      const system = req.messages.find((m) => m.role === "system")?.content;
      return {
        url: "https://api.anthropic.com/v1/messages",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: req.model,
          max_tokens: req.max_tokens ?? 1024,
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
          ...(system ? { system } : {}),
          messages: req.messages
            .filter((m) => m.role !== "system")
            .map((m) => ({ role: m.role, content: m.content })),
        }),
      };
    }
    default:
      throw new Error(`unsupported provider: ${provider}`);
  }
}

function parseOpenAiCompatible(status: number, json: any): UpstreamResult {
  if (status >= 200 && status < 300) {
    const choice = json?.choices?.[0];
    const content: string | undefined = choice?.message?.content;
    if (typeof content !== "string") {
      return { ok: false, status, errorCode: "parse_error", errorMessage: "no content in response" };
    }
    return {
      ok: true,
      status,
      content,
      finishReason: choice?.finish_reason,
      usage: json?.usage
        ? {
            promptTokens: json.usage.prompt_tokens ?? 0,
            completionTokens: json.usage.completion_tokens ?? 0,
          }
        : undefined,
      upstreamRequestId: json?.id,
    };
  }
  return {
    ok: false,
    status,
    errorCode: json?.error?.code ?? json?.error?.type ?? `http_${status}`,
    errorMessage: json?.error?.message ?? JSON.stringify(json).slice(0, 200),
  };
}

function parseAnthropic(status: number, json: any): UpstreamResult {
  if (status >= 200 && status < 300) {
    const text = (json?.content ?? [])
      .filter((c: any) => c?.type === "text")
      .map((c: any) => c.text)
      .join("");
    if (!text) {
      return { ok: false, status, errorCode: "parse_error", errorMessage: "no text content" };
    }
    return {
      ok: true,
      status,
      content: text,
      finishReason: json?.stop_reason,
      usage: json?.usage
        ? {
            promptTokens: json.usage.input_tokens ?? 0,
            completionTokens: json.usage.output_tokens ?? 0,
          }
        : undefined,
      upstreamRequestId: json?.id,
    };
  }
  return {
    ok: false,
    status,
    errorCode: json?.error?.type ?? `http_${status}`,
    errorMessage: json?.error?.message ?? JSON.stringify(json).slice(0, 200),
  };
}

/** Call one provider key; never throws for HTTP-level outcomes. */
export async function callProvider(
  provider: string,
  apiKey: string,
  req: ChatCompletionRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<UpstreamResult> {
  const call = buildFor(provider, apiKey, req);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(call.url, {
      method: "POST",
      headers: call.headers,
      body: call.body,
      signal: controller.signal,
    });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return provider === "anthropic"
      ? parseAnthropic(res.status, json)
      : parseOpenAiCompatible(res.status, json);
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: 504,
      errorCode: aborted ? "timeout" : "network_error",
      errorMessage: aborted ? "upstream timeout" : String(err).slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
}
