"use client";

import { Logo } from "./Logo";

function StatusBar({ windowTitle }: { windowTitle: string }) {
  return (
    <div className="shrink-0 flex items-center justify-between px-4 py-2 border-b-2 border-ink bg-bg-raised font-mono text-[11px] sm:text-xs text-ink">
      <div className="flex items-center gap-3">
        <Logo className="w-4 h-4" />
        <span className="hidden sm:inline text-ink-muted">Shows &nbsp; Movies</span>
      </div>
      <span className="text-ink-muted truncate px-2">{windowTitle}</span>
    </div>
  );
}

function Wave() {
  return (
    <svg
      className="absolute inset-0 w-full h-full"
      preserveAspectRatio="none"
      viewBox="0 0 100 100"
      aria-hidden="true"
    >
      <path
        d="M0 38 C 18 30, 30 46, 48 40 S 78 26, 100 34 L100 100 L0 100 Z"
        className="fill-brand-100"
        opacity="0.9"
      />
      <path
        d="M0 52 C 22 46, 34 60, 55 54 S 82 44, 100 50 L100 100 L0 100 Z"
        className="fill-brand-200"
        opacity="0.55"
      />
    </svg>
  );
}

/**
 * The page is exactly one dynamic viewport tall. The top bar takes what it
 * needs and the content area gets the rest. The card sits in that area and
 * only the area scrolls, and only when the card is taller than the space
 * (a very short screen, zoom above 100%, or a tall second step screen). The
 * auto margins centre the card without ever clipping its top or bottom.
 */
export function AuthHero({
  windowTitle,
  children,
}: {
  windowTitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="h-screen supports-[height:100dvh]:h-dvh bg-bg relative overflow-hidden flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <StatusBar windowTitle={windowTitle} />
      <div className="relative flex-1 min-h-0">
        <Wave />

        {/* mascot, shrinks with the available height */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/raccoon-hero.png"
          alt=""
          aria-hidden="true"
          className="hidden md:block absolute left-4 lg:left-12 bottom-0 w-80 lg:w-[26rem] max-h-[72%] object-contain object-left-bottom opacity-90 pointer-events-none select-none"
        />

        {/* window */}
        <div className="relative h-full overflow-y-auto flex px-4 py-4 [@media(max-height:640px)]:py-2">
          <div className="w-full max-w-sm my-auto mx-auto md:mx-0 md:ml-auto md:mr-[18%] border-2 border-ink rounded-2xl bg-bg-raised shadow-card overflow-hidden shrink-0">
            <div className="flex items-center gap-1.5 px-4 py-2 border-b-2 border-ink bg-bg-overlay">
              <span className="w-2.5 h-2.5 rounded-full border border-ink" />
              <span className="w-2.5 h-2.5 rounded-full border border-ink" />
            </div>
            {/* Under 640px tall the spacing tightens a little so the taller pages (register) still fit. */}
            <div className="p-6 [@media(max-height:760px)]:p-5 [@media(max-height:640px)]:p-4 [@media(max-height:640px)]:[&_h1]:text-2xl [@media(max-height:640px)]:[&_p.mb-6]:!mb-3 [@media(max-height:640px)]:[&_form>*+*]:!mt-3">
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
