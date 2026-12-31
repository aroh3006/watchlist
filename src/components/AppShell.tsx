"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { useEffect, useRef } from "react";
import {
  HomeIcon,
  TvIcon,
  FilmIcon,
  CompassIcon,
  CalendarIcon,
  ListIcon,
  BarChartIcon,
  UserIcon,
  ShieldIcon,
} from "./icons";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import type { ReactNode } from "react";

const NAV_ITEMS = [
  { href: "/", label: "Home", icon: HomeIcon },
  { href: "/shows", label: "Shows", icon: TvIcon },
  { href: "/movies", label: "Movies", icon: FilmIcon },
  { href: "/discover", label: "Discover", icon: CompassIcon },
  { href: "/upcoming", label: "Upcoming", icon: CalendarIcon },
  { href: "/lists", label: "Lists", icon: ListIcon },
  { href: "/stats", label: "Statistics", icon: BarChartIcon },
  { href: "/profile", label: "Profile", icon: UserIcon },
  { href: "/security", label: "Security", icon: ShieldIcon },
];

// Security is left out of the bottom bar on purpose. Five tabs already fill
// a 375px screen, so it is reached from the Profile page instead.
const MOBILE_ITEMS = [
  NAV_ITEMS[0],
  NAV_ITEMS[1],
  NAV_ITEMS[2],
  NAV_ITEMS[3],
  NAV_ITEMS[7],
];

export default function AppShell({ children, username }: { children: ReactNode; username: string }) {
  const pathname = usePathname();
  const scrollRef = useRef<HTMLDivElement>(null);

  // The sidebar lives outside the scrollable content area now, so route
  // navigation no longer resets scroll position on its own (that used to be
  // the browser scrolling the whole page back to the top). Do it by hand so
  // a new page doesn't open already scrolled down.
  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="h-screen supports-[height:100dvh]:h-dvh flex bg-bg text-ink overflow-hidden pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      {/* Fixed rail, 12.75rem. The root font size is 118%, so that is about
          240px. The logo and footer stay put. Only the nav list scrolls, and
          only when the window is too short to fit every item. */}
      <aside className="hidden md:flex md:flex-col w-[12.75rem] shrink-0 h-screen border-r border-border bg-bg-raised px-3 py-5">
        <Link href="/" className="shrink-0 flex items-center gap-2.5 px-2 mb-5 focus-ring rounded">
          {/* Hardcoded rather than theme tokens on purpose, the mark keeps its
              one look in both themes instead of picking up dark mode's
              colors. */}
          <span className="w-8 h-8 rounded-lg bg-[#ece4d1] border border-[#e6dfc9] flex items-center justify-center">
            <Logo className="w-6 h-6" />
          </span>
          <span className="font-display font-semibold text-lg tracking-tight">Watchlist</span>
        </Link>
        <nav className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1" aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href));
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`shrink-0 flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors focus-ring ${
                  active ? "bg-brand-100 text-brand-600" : "text-ink-muted hover:text-ink hover:bg-bg-overlay"
                }`}
              >
                <Icon width={20} height={20} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        {/* Two rows. At this width the name, toggle and Sign out do not all
            fit on one line, and a long username would have no room left. */}
        <div className="shrink-0 mt-3 pt-3 px-1 border-t border-border-subtle">
          <p className="min-w-0 text-sm text-ink-muted truncate" title={`@${username}`}>
            @{username}
          </p>
          <div className="mt-1 flex items-center justify-between gap-1">
            <ThemeToggle />
            <button
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="text-xs text-ink-faint hover:text-ink focus-ring rounded px-2 py-1"
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <div ref={scrollRef} className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto">
        <main className="flex-1 pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0">{children}</main>
      </div>

      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-bg-raised/95 backdrop-blur border-t border-border flex items-stretch pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
        aria-label="Primary"
      >
        {MOBILE_ITEMS.map((item) => {
          // Security has no tab of its own on mobile, so Profile stays lit on it.
          const active =
            pathname === item.href ||
            (item.href !== "/" && pathname.startsWith(item.href)) ||
            (item.href === "/profile" && pathname.startsWith("/security"));
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-[11px] focus-ring ${
                active ? "text-brand-500" : "text-ink-faint"
              }`}
            >
              <Icon width={22} height={22} />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
