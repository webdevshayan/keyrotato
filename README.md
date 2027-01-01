# KeyRotato

One **OpenAI-compatible endpoint** in front of many provider API keys.
Keys are encrypted at rest (AES-256-GCM), rotated round-robin, skipped while
unhealthy, and marked quota-exhausted for the day on upstream 429 — with
automatic fallback to the next key. Every attempt is logged to `request_log`
(no key material, ever).

Next.js 15 (App Router) · TypeScript strict · Drizzle + Turso · Tailwind 4 ·
Vercel.

## Use

```bash
curl -X POST https://<host>/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model":"gemini-2.0-flash","messages":[{"role":"user","content":"hello"}]}'
```

- Provider is **inferred from the model** (`claude…`/`anthropic/…` → anthropic,
  `gemini…`/`google/…` → gemini, else OpenAI-compatible), or forced with the
  `x-kr-provider` header (`openai` | `openrouter` | `anthropic` | `gemini`).
- Response is the OpenAI chat.completion shape plus `provider` and
  `x-kr-attempts` (how many keys were tried).
- Errors are OpenAI-shaped (`error.type`: `invalid_request_error` |
  `gateway_error`), with `request_id`.

## Rotation rules

| Upstream outcome | Effect |
| --- | --- |
| 2xx | Key used; `used_today += 1`; falls back only if the day's quota is now exhausted |
| 429 | Key marked **quota_exceeded** until the next UTC midnight; next key tried |
| 401 / 403 / 5xx | Key marked **unhealthy for 60 s**; next key tried |
| 400 (and other 4xx) | Client error — surfaced immediately (rotation cannot fix a bad request) |
| No usable key after 3 attempts | `502` `gateway_error` / `no_healthy_keys` |

Round-robin order is derived from `last_used_at` (persisted), so it is fair
across serverless instances. Daily windows reset at UTC midnight (lazily on
read, plus `POST /api/cron/reset-quotas` guarded by `CRON_SECRET`).

## Admin console

`/admin` — unlock with `ADMIN_PASSWORD` (HttpOnly signed session cookie,
fresh nonce per login, 12h expiry; login is rate-limited). Add/remove keys, see `used_today / quota_per_day`, status
(active / quota_exceeded / unhealthy), and last-used. Key plaintexts are typed
once, encrypted server-side, and never returned by any endpoint.

## API surface

| Route | Auth | Purpose |
| --- | --- | --- |
| `POST /v1/chat/completions` | `Bearer GATEWAY_API_KEY` (public mode only via `PUBLIC_GATEWAY=1`) | Unified chat completion |
| `POST /api/admin/login` / `DELETE` | — | Session cookie in/out |
| `GET/POST/DELETE /api/admin/keys` | admin cookie | Manage keys |
| `POST /api/cron/reset-quotas` | `Bearer CRON_SECRET` | Daily reset |
| `GET /health`-equivalent | — | Use `/` (static) — no dedicated health route in v0 |

## Environment

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | Turso/libsql URL with embedded auth token |
| `ENCRYPTION_KEY` | 32-byte base64 AES key (`openssl rand -base64 32`) |
| `ADMIN_PASSWORD` | Admin console password |
| `GATEWAY_API_KEY` | Bearer key callers must send to `/v1/chat/completions`; unset = endpoint fails closed (503) unless `PUBLIC_GATEWAY=1` |
| `PUBLIC_GATEWAY` | Set to `1` to explicitly allow unauthenticated gateway traffic (zero-config demo mode) |
| `CRON_SECRET` | Bearer guard for the reset cron |

## Data model

`provider_keys(id, provider, label, encrypted_key, quota_per_day, used_today,
reset_at, status, unhealthy_until, last_used_at, created_at)` — the spec
minimum plus the operational fields the rotation engine needs.
`request_log(id, request_id, provider, key_id, model, latency_ms, status,
error_code, created_at)`.

## Tests

```bash
npm run typecheck   # tsc strict
npm test            # vitest: adapters, rotation, engine (20 tests)
```

The engine is storage-agnostic (`EngineDb` interface) — tests drive it with an
in-memory fake DB and injected `fetch`, covering: LRU ordering, 429 →
quota-exceeded + fallback, 5xx/401 → 60s health backoff + retry, 400 →
immediate client error, max-attempts 502, and a no-key-leak assertion.

## Scope cuts (v0)

- No streaming (SSE) — non-streaming completions only.
- Admin rate limiting is per-instance (memory); it blunts stuffing, not a
  global quota.
- Quota windows are UTC-midnight, not per-key timezone.
- No per-key models allowlist.

## Deploy

Pushes to `main` auto-deploy to Vercel production via GitHub Actions
(`VERCEL_TOKEN`, `PROJECT_ID`, `TEAM_ID` repo secrets). Manual:
`vercel --prod`.

## License

MIT
