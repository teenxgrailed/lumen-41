import Script from "next/script";

import "@excalidraw/excalidraw/index.css";

import { AttributionCapture } from "@/components/consent/AttributionCapture";
import { CookieConsent } from "@/components/consent/CookieConsent";
import "@/components/consent/cookie-consent.css";
import { AmbientBackdrop } from "@/components/liquid";
import { Providers } from "@/components/providers";

import { CHUNK_RELOAD_SCRIPT } from "@/lib/pwa/chunk-reload";
import { THEME_INIT_SCRIPT } from "@/lib/theme-init";

import "./globals.css";
import {
  INSTALL_HEAD,
  metadata as baseMetadata,
  viewport as baseViewport,
} from "./metadata";

export const metadata = baseMetadata;
export const viewport = baseViewport;

const FIGMA_CAPTURE_ENABLED =
  process.env.NODE_ENV !== "production" &&
  process.env.NEEDT_FIGMA_CAPTURE === "1";

// Cookieless Umami analytics, inlined at build time; absent means off. It
// loads only after the visitor accepts (CookieConsent), never from the head.
//
// Do not set it for the app yet: the page counter does not follow the "Share
// usage data" switch (`prefs.usage`), so it would count people who said no.
const UMAMI_WEBSITE_ID = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID?.trim();

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className="dark h-full"
      data-app-theme="needt"
      data-needt-motion="on"
      suppressHydrationWarning
    >
      <head>
        {/* Install tags in the shell's <head>, not in the streamed metadata
         * (see INSTALL_HEAD): iOS reads them when the page is added. */}
        <link rel="manifest" href={INSTALL_HEAD.manifest} />
        {INSTALL_HEAD.meta.map((m) => (
          <meta key={m.name} name={m.name} content={m.content} />
        ))}
        <link rel="apple-touch-icon" {...INSTALL_HEAD.appleTouchIcon} />
        <Script
          id="theme-init"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        {/* A page from one build whose CSS/JS chunks are gone (a deploy swapped
         * the container) reloads once instead of staying blank. */}
        <Script
          id="chunk-reload"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: CHUNK_RELOAD_SCRIPT }}
        />
        {/* ?edgedebug loads a panel that reports what sits at the screen
         * edges (Safari 26 bar bands); edge-debug-dock.js reports the dock, the
         * page's tail and the viewport. Nothing loads without the param. */}
        <Script
          id="edge-debug-loader"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html:
              'if(/[?&]edgedebug\\b/.test(location.search)){var s=document.createElement("script");s.src="/edge-debug.js";document.head.appendChild(s);var d=document.createElement("script");d.src="/edge-debug-dock.js";document.head.appendChild(d);}',
          }}
        />
        {FIGMA_CAPTURE_ENABLED ? (
          <Script
            id="figma-local-capture"
            src="https://mcp.figma.com/mcp/html-to-design/capture.js"
            strategy="afterInteractive"
          />
        ) : null}
      </head>
      <body className="flex h-full flex-col bg-[var(--surface-canvas)] antialiased">
        <CookieConsent umamiWebsiteId={UMAMI_WEBSITE_ID} />
        <AttributionCapture />
        <AmbientBackdrop />
        <div className="relative z-10 flex min-h-full flex-col">
          <Providers>{children}</Providers>
        </div>
      </body>
    </html>
  );
}
