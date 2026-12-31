import { NextRequest, NextResponse } from "next/server";
import { makeEngineDb } from "@/lib/engine-db";
import { handleChatCompletion } from "@/lib/engine";
import type { ChatCompletionRequest } from "@/lib/adapters";
import { isProvider } from "@/lib/rotation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /v1/chat/completions — the unified OpenAI-compatible gateway.
 * Provider inferred from the model, or forced via x-kr-provider.
 * Streaming is not supported in v0 (documented scope cut).
 */
export async function POST(req: NextRequest) {
  let body: ChatCompletionRequest;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { message: "invalid JSON body", type: "invalid_request_error" } },
      { status: 400 },
    );
  }

  if (!body?.model || typeof body.model !== "string") {
    return NextResponse.json(
      { error: { message: "model is required", type: "invalid_request_error" } },
      { status: 400 },
    );
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json(
      { error: { message: "messages must be a non-empty array", type: "invalid_request_error" } },
      { status: 400 },
    );
  }

  const forced = req.headers.get("x-kr-provider");
  if (forced && !isProvider(forced)) {
    return NextResponse.json(
      {
        error: {
          message: `x-kr-provider must be one of: openai, openrouter, anthropic, gemini`,
          type: "invalid_request_error",
        },
      },
      { status: 400 },
    );
  }
  const requestId = req.headers.get("x-request-id") ?? crypto.randomUUID();
  try {
    const result = await handleChatCompletion(makeEngineDb(), body, {
    requestId,
    provider: forced ?? undefined,
  });
    const res = NextResponse.json(result.body, { status: result.status });
    res.headers.set("x-request-id", requestId);
    res.headers.set("x-kr-attempts", String(result.attempts.length));
    return res;
  } catch (err) {
    // Structured error log without any key material.
    console.error(
      JSON.stringify({ level: "error", msg: "gateway failure", requestId, error: String(err).slice(0, 200) }),
    );
    return NextResponse.json(
      {
        error: {
          message: "gateway internal error",
          type: "gateway_error",
          request_id: requestId,
        },
      },
      { status: 500 },
    );
  }
}
