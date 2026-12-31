"use client";

import { useEffect, useState } from "react";
import { DownloadIcon } from "./icons";
import {
  INSTALL_AVAILABLE_EVENT,
  installMode,
  isIosDevice,
  isStandaloneDisplay,
  type InstallMode,
} from "@/lib/pwa";

/**
 * "Install app" control for the bottom of the Profile page. Chromium browsers
 * get a button that opens the real install prompt. iPhone and iPad have no
 * prompt API, so they get a button that shows the Share, Add to Home Screen
 * steps. It renders nothing in other browsers, and nothing once the app is
 * already running installed.
 */
export function InstallAppButton() {
  const [mode, setMode] = useState<InstallMode>("hidden");
  const [hintOpen, setHintOpen] = useState(false);

  useEffect(() => {
    function evaluate() {
      const standalone = isStandaloneDisplay(
        window.matchMedia("(display-mode: standalone)").matches,
        (navigator as Navigator & { standalone?: boolean }).standalone
      );
      setMode(
        installMode({
          standalone,
          hasPrompt: !!window.__installPrompt,
          ios: isIosDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
        })
      );
    }
    evaluate();
    window.addEventListener(INSTALL_AVAILABLE_EVENT, evaluate);
    return () => window.removeEventListener(INSTALL_AVAILABLE_EVENT, evaluate);
  }, []);

  async function install() {
    const evt = window.__installPrompt;
    if (!evt) return;
    await evt.prompt();
    await evt.userChoice;
    // A prompt event can only be used once. Whatever the choice, drop it.
    window.__installPrompt = null;
    window.dispatchEvent(new Event(INSTALL_AVAILABLE_EVENT));
  }

  if (mode === "hidden") return null;

  return (
    <div className="mt-8" data-testid="install-app">
      <button
        type="button"
        onClick={mode === "prompt" ? install : () => setHintOpen((o) => !o)}
        aria-expanded={mode === "ios-hint" ? hintOpen : undefined}
        className="inline-flex items-center gap-2 rounded-lg border border-border bg-bg-overlay px-3.5 py-2.5 text-sm text-ink hover:border-brand-700 transition-colors focus-ring"
      >
        <DownloadIcon width={18} height={18} />
        Install app
      </button>
      {mode === "ios-hint" && hintOpen && (
        <p className="mt-2 max-w-xs text-xs text-ink-muted" role="status">
          Tap Share, then Add to Home Screen.
        </p>
      )}
    </div>
  );
}
