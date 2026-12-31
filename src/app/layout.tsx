import type { Metadata, Viewport } from "next";
import { Space_Mono } from "next/font/google";
import "./globals.css";
import SessionProviderClient from "@/components/SessionProviderClient";
import { ThemeSync } from "@/components/ThemeSync";
import { THEME_INIT_SCRIPT, THEME_COLORS } from "@/lib/theme";
import { INSTALL_CAPTURE_SCRIPT } from "@/lib/pwa";

// Helvetica isn't distributable as a web font (no Google Fonts license for
// it). This stack renders genuine Helvetica on macOS/iOS, where the OS
// ships it, and falls back to Arial elsewhere, a metrically-identical clone.
const spaceMono = Space_Mono({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Watchlist",
  description: "Track what you watch. Discover what's next.",
  icons: { apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Watchlist", statusBarStyle: "default" },
  // Chrome wants the unprefixed tag too. The prefixed one stays for iOS.
  other: { "mobile-web-app-capable": "yes" },
};

// viewport-fit=cover lets the page extend under the notch and home indicator.
// The shell pads itself with the safe-area insets so nothing is hidden there.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: THEME_COLORS.light,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={spaceMono.variable} suppressHydrationWarning>
      <head>
        {/* Sets the dark class before first paint, from the stored choice or
            the OS preference, so there is no flash of the wrong theme. This
            has to run this early, a useEffect in a component would only run
            after the first (wrongly themed) frame is already on screen. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* Catches the browser's install prompt event, which fires before
            React hydrates, so the Install app button can use it later. */}
        <script dangerouslySetInnerHTML={{ __html: INSTALL_CAPTURE_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">
        <ThemeSync />
        <SessionProviderClient>{children}</SessionProviderClient>
      </body>
    </html>
  );
}
