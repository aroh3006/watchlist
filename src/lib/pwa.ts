// Install-prompt helpers. The browser fires `beforeinstallprompt` once, early
// in the page load, usually before any React component has mounted. The
// inline script below catches it and parks it on window, so a button that
// mounts later (the Profile page after a client-side navigation) can still
// use it.

export const INSTALL_AVAILABLE_EVENT = "watchlist-install-available";

export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    __installPrompt?: InstallPromptEvent | null;
  }
}

export const INSTALL_CAPTURE_SCRIPT = `
(function () {
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    window.__installPrompt = e;
    window.dispatchEvent(new Event("${INSTALL_AVAILABLE_EVENT}"));
  });
  window.addEventListener("appinstalled", function () {
    window.__installPrompt = null;
    window.dispatchEvent(new Event("${INSTALL_AVAILABLE_EVENT}"));
  });
})();
`;

/** iPhone, iPad and iPod. Recent iPads report themselves as a Mac with a touch screen. */
export function isIosDevice(userAgent: string, platform: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPad|iPod/.test(userAgent)) return true;
  return platform === "MacIntel" && maxTouchPoints > 1;
}

/** True when the app is running as an installed app instead of in a browser tab. */
export function isStandaloneDisplay(displayModeMatches: boolean, iosStandalone: boolean | undefined): boolean {
  return displayModeMatches || iosStandalone === true;
}

export type InstallMode = "hidden" | "prompt" | "ios-hint";

/** Which install control to show. */
export function installMode(opts: { standalone: boolean; hasPrompt: boolean; ios: boolean }): InstallMode {
  if (opts.standalone) return "hidden";
  if (opts.hasPrompt) return "prompt";
  if (opts.ios) return "ios-hint";
  return "hidden";
}
