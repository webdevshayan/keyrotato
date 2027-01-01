import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "KeyRotato — multi-provider LLM key rotation gateway",
  description:
    "One OpenAI-compatible endpoint in front of encrypted, rotating provider keys with quota accounting and health fallback.",
};

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      name: "KeyRotato",
      url: "https://keyrotato.vercel.app",
      description:
        "One OpenAI-compatible endpoint in front of encrypted, rotating provider keys.",
    },
    {
      "@type": "SoftwareApplication",
      name: "KeyRotato",
      url: "https://keyrotato.vercel.app",
      description:
        "Multi-provider LLM key rotation gateway: AES-256-GCM encrypted keys, round-robin rotation, health fallback, quota accounting.",
    },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="antialiased">
      <body className="min-h-screen bg-zinc-950 text-zinc-100">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        {children}
      </body>
    </html>
  );
}
