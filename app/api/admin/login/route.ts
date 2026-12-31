import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE,
  adminSessionToken,
  clientIp,
  constantTimeEqual,
  cookieSecure,
  expectedPassword,
  rateLimit,
} from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const LOGIN_WINDOW_MS = 5 * 60_000;
const LOGIN_MAX_ATTEMPTS = 10;

export async function POST(req: NextRequest) {
  const password = expectedPassword();
  if (!password) {
    return NextResponse.json(
      { ok: false, error: "ADMIN_PASSWORD is not configured" },
      { status: 503 },
    );
  }
  // Rate limit before any comparison (credential-stuffing blunting).
  if (!rateLimit(`login:${clientIp(req)}`, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS)) {
    return NextResponse.json(
      { ok: false, error: "too many attempts; try later" },
      { status: 429 },
    );
  }

  let body: { password?: string } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const given = typeof body.password === "string" ? body.password : "";
  if (!constantTimeEqual(given, password)) {
    return NextResponse.json({ ok: false, error: "wrong password" }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, adminSessionToken(password), {
    httpOnly: true,
    secure: cookieSecure(req),
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  return res;
}

export async function DELETE(req: NextRequest) {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}
