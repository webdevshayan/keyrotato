"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Admin console. Auth is a single ADMIN_PASSWORD; the session is an
 * HttpOnly HMAC cookie set by /api/admin/login. The key plaintext is typed
 * once, encrypted server-side, and never returned by any endpoint.
 */

interface KeyRow {
  id: string;
  provider: string;
  label: string;
  quotaPerDay: number;
  usedToday: number;
  resetAt: string;
  status: string;
  unhealthyUntil: number;
  lastUsedAt: number | null;
}

const PROVIDERS = ["openai", "openrouter", "anthropic", "gemini"];

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [keys, setKeys] = useState<KeyRow[]>([]);
  const [provider, setProvider] = useState("gemini");
  const [label, setLabel] = useState("");
  const [keyValue, setKeyValue] = useState("");
  const [quota, setQuota] = useState("1000");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/keys", { cache: "no-store" });
    if (res.status === 401) {
      setAuthed(false);
      return;
    }
    const data = await res.json();
    setKeys(data.keys ?? []);
    setAuthed(true);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    setBusy(false);
    if (res.ok) {
      setPassword("");
      load();
    } else {
      const data = await res.json().catch(() => ({}));
      setMessage(data.error ?? `login failed (${res.status})`);
    }
  }

  async function addKey(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    const res = await fetch("/api/admin/keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider,
        label: label || undefined,
        key: keyValue,
        quotaPerDay: Number(quota) || 1000,
      }),
    });
    setBusy(false);
    if (res.ok) {
      setKeyValue("");
      setLabel("");
      setMessage("key added (encrypted at rest)");
      load();
    } else {
      const data = await res.json().catch(() => ({}));
      setMessage(data.error ?? `add failed (${res.status})`);
    }
  }

  async function removeKey(id: string) {
    setBusy(true);
    await fetch(`/api/admin/keys?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    setBusy(false);
    load();
  }

  if (authed === null) {
    return <main className="mx-auto max-w-xl px-6 py-16 text-zinc-400">loading…</main>;
  }

  if (!authed) {
    return (
      <main className="mx-auto max-w-md px-6 py-16">
        <h1 className="text-2xl font-semibold">KeyRotato admin</h1>
        <form onSubmit={login} className="mt-6 flex gap-2">
          <input
            type="password"
            placeholder="admin password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2"
          />
          <button
            disabled={busy}
            className="rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            Unlock
          </button>
        </form>
        {message && <p className="mt-3 text-sm text-red-400">{message}</p>}
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Keys</h1>
        <button
          onClick={async () => {
            await fetch("/api/admin/login", { method: "DELETE" });
            setAuthed(false);
          }}
          className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-400 hover:text-zinc-200"
        >
          Sign out
        </button>
      </div>

      <table className="mt-6 w-full border-collapse text-sm">
        <thead>
          <tr className="text-left text-zinc-500">
            <th className="p-2">Provider</th>
            <th className="p-2">Label</th>
            <th className="p-2">Quota / used today</th>
            <th className="p-2">Status</th>
            <th className="p-2">Last used</th>
            <th className="p-2"></th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k.id} className="border-t border-zinc-800">
              <td className="p-2 font-medium">{k.provider}</td>
              <td className="p-2 text-zinc-400">{k.label}</td>
              <td className="p-2">
                {k.usedToday}/{k.quotaPerDay}
              </td>
              <td className="p-2">
                <span
                  className={
                    k.status === "active"
                      ? k.unhealthyUntil > Date.now()
                        ? "text-amber-400"
                        : "text-emerald-400"
                      : "text-red-400"
                  }
                >
                  {k.status === "active" && k.unhealthyUntil > Date.now() ? "unhealthy" : k.status}
                </span>
              </td>
              <td className="p-2 text-zinc-500">
                {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleTimeString() : "never"}
              </td>
              <td className="p-2 text-right">
                <button
                  onClick={() => removeKey(k.id)}
                  disabled={busy}
                  className="rounded border border-red-900 px-2 py-1 text-xs text-red-400 hover:bg-red-950"
                >
                  remove
                </button>
              </td>
            </tr>
          ))}
          {keys.length === 0 && (
            <tr>
              <td colSpan={6} className="p-4 text-center text-zinc-500">
                no keys yet — add one below
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <h2 className="mt-10 text-lg font-medium">Add a key</h2>
      <form onSubmit={addKey} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5">
        <select
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 sm:col-span-1"
        >
          {PROVIDERS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <input
          placeholder="label (optional)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 sm:col-span-1"
        />
        <input
          type="password"
          placeholder="provider API key"
          value={keyValue}
          onChange={(e) => setKeyValue(e.target.value)}
          required
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 sm:col-span-2"
        />
        <input
          type="number"
          min={1}
          placeholder="quota/day"
          value={quota}
          onChange={(e) => setQuota(e.target.value)}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 sm:col-span-1"
        />
        <button
          disabled={busy}
          className="rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-500 disabled:opacity-50 sm:col-span-5"
        >
          Add key (encrypted at rest)
        </button>
      </form>
      {message && <p className="mt-3 text-sm text-zinc-400">{message}</p>}
    </main>
  );
}
