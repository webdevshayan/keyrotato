export default function Home() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">KeyRotato</h1>
      <p className="mt-3 text-zinc-400">
        One OpenAI-compatible endpoint in front of your provider keys. Keys are
        encrypted at rest (AES-256-GCM), rotated round-robin, skipped when
        unhealthy, and marked quota-exhausted for the day on upstream 429 — with
        automatic fallback to the next key.
      </p>

      <h2 className="mt-10 text-lg font-medium">Use it</h2>
      <pre className="mt-3 overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900 p-4 text-sm">
        <code>{`curl -X POST https://<host>/v1/chat/completions \\
  -H 'content-type: application/json' \\
  -d '{
    "model": "gemini-2.0-flash",
    "messages": [{"role": "user", "content": "hello"}]
  }'`}</code>
      </pre>
      <p className="mt-3 text-sm text-zinc-500">
        Provider is inferred from the model (or forced with the
        <code className="mx-1">x-kr-provider</code> header:
        openai / openrouter / anthropic / gemini).
      </p>

      <a
        href="/admin"
        className="mt-10 inline-block rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
      >
        Admin console
      </a>
    </main>
  );
}
