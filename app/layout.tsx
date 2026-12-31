import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "KeyRotato — multi-provider LLM key rotation gateway",
  description:
    "One OpenAI-compatible endpoint in front of encrypted, rotating provider keys with quota accounting and health fallback.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="antialiased">
      <body className="min-h-screen bg-zinc-950 text-zinc-100">{children}</body>
    </html>
  );
}
