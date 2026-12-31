import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import manifest from "@/app/manifest";
import { installMode, isIosDevice, isStandaloneDisplay, INSTALL_CAPTURE_SCRIPT } from "@/lib/pwa";

const pub = (f: string) => path.join(process.cwd(), "public", f);

// A PNG stores its width and height as two big-endian integers at byte 16.
function pngSize(file: string) {
  const b = readFileSync(pub(file));
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe("web app manifest", () => {
  const m = manifest();

  it("has the required identity and display fields", () => {
    expect(m.name).toBe("Watchlist");
    expect(m.short_name).toBe("Watchlist");
    expect(m.start_url).toBe("/");
    expect(m.display).toBe("standalone");
  });

  it("uses the light theme colour for both theme and background", () => {
    expect(m.theme_color).toBe("#f3ede0");
    expect(m.background_color).toBe("#f3ede0");
  });

  it("lists 192, 512 and maskable 512 icons that exist at those sizes", () => {
    const icons = m.icons ?? [];
    const want = [
      { src: "/icon-192.png", size: 192, purpose: "any" },
      { src: "/icon-512.png", size: 512, purpose: "any" },
      { src: "/icon-maskable-512.png", size: 512, purpose: "maskable" },
    ];
    for (const w of want) {
      const icon = icons.find((i) => i.src === w.src);
      expect(icon?.purpose).toBe(w.purpose);
      expect(icon?.sizes).toBe(`${w.size}x${w.size}`);
      expect(existsSync(pub(w.src.slice(1)))).toBe(true);
      expect(pngSize(w.src.slice(1))).toEqual({ w: w.size, h: w.size });
    }
  });

  it("has a 180 apple touch icon", () => {
    expect(pngSize("apple-touch-icon.png")).toEqual({ w: 180, h: 180 });
  });
});

describe("install helpers", () => {
  it("detects iPhone, iPad and a touch Mac, but not a desktop Mac or Android", () => {
    expect(isIosDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", "iPhone", 5)).toBe(true);
    expect(isIosDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5)).toBe(true);
    expect(isIosDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 0)).toBe(false);
    expect(isIosDevice("Mozilla/5.0 (Linux; Android 14)", "Linux armv8l", 5)).toBe(false);
  });

  it("treats either display-mode or navigator.standalone as installed", () => {
    expect(isStandaloneDisplay(true, undefined)).toBe(true);
    expect(isStandaloneDisplay(false, true)).toBe(true);
    expect(isStandaloneDisplay(false, false)).toBe(false);
    expect(isStandaloneDisplay(false, undefined)).toBe(false);
  });

  it("shows the prompt button only when the browser offered a prompt", () => {
    expect(installMode({ standalone: false, hasPrompt: true, ios: false })).toBe("prompt");
    expect(installMode({ standalone: false, hasPrompt: false, ios: false })).toBe("hidden");
  });

  it("shows the iOS hint button on iOS without a prompt", () => {
    expect(installMode({ standalone: false, hasPrompt: false, ios: true })).toBe("ios-hint");
  });

  it("hides everything when already running installed", () => {
    expect(installMode({ standalone: true, hasPrompt: true, ios: false })).toBe("hidden");
    expect(installMode({ standalone: true, hasPrompt: false, ios: true })).toBe("hidden");
  });

  it("capture script is valid JavaScript", () => {
    expect(() => new Function(INSTALL_CAPTURE_SCRIPT)).not.toThrow();
  });
});
