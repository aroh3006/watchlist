import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { THEME_COLORS, THEME_INIT_SCRIPT, applyThemeClass, setTheme } from "@/lib/theme";
import manifest from "@/app/manifest";

const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

function tokenAsHex(block: string): string {
  const m = block.match(/--color-bg:\s*(\d+)\s+(\d+)\s+(\d+);/);
  if (!m) throw new Error("no --color-bg token");
  return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
}

describe("theme colours", () => {
  it("light matches the light page background token and the manifest", () => {
    const light = css.match(/:root\s*\{[^}]*\}/)![0];
    expect(THEME_COLORS.light).toBe(tokenAsHex(light));
    expect(manifest().theme_color).toBe(THEME_COLORS.light);
    expect(manifest().background_color).toBe(THEME_COLORS.light);
  });

  it("dark matches the dark page background token", () => {
    const dark = css.match(/\.dark\s*\{[^}]*\}/)![0];
    expect(THEME_COLORS.dark).toBe(tokenAsHex(dark));
  });

  it("styles the html element with the page background", () => {
    expect(css).toMatch(/html\s*\{\s*background-color:\s*rgb\(var\(--color-bg\)\);/);
  });
});

// A tiny stand-in for the parts of the DOM these functions touch.
function fakeDom(initialTags: number) {
  const classes = new Set<string>();
  const tags: { content: string; name?: string; setAttribute: (k: string, v: string) => void }[] = [];
  const mk = () => {
    const t: any = { content: "", setAttribute(_k: string, v: string) { t.content = v; } };
    return t;
  };
  for (let i = 0; i < initialTags; i++) {
    const t = mk();
    t.content = THEME_COLORS.light;
    tags.push(t);
  }
  const doc: any = {
    documentElement: {
      classList: {
        add: (c: string) => classes.add(c),
        toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)),
        contains: (c: string) => classes.has(c),
      },
    },
    head: { appendChild: (t: any) => tags.push(t) },
    createElement: () => mk(),
    querySelectorAll: () => tags,
  };
  return { doc, tags, classes };
}

const realDocument = (globalThis as any).document;
const realWindow = (globalThis as any).window;
afterEach(() => {
  (globalThis as any).document = realDocument;
  (globalThis as any).window = realWindow;
});

function runInit(doc: any, stored: string | null) {
  const storage = { getItem: () => stored };
  new Function("localStorage", "document", THEME_INIT_SCRIPT)(storage, doc);
}

describe("init script", () => {
  it("sets the dark class and the dark colour before first paint", () => {
    const { doc, tags, classes } = fakeDom(1);
    runInit(doc, "dark");
    expect(classes.has("dark")).toBe(true);
    expect(tags[0].content).toBe(THEME_COLORS.dark);
  });

  it("leaves light alone when light is stored or nothing is", () => {
    for (const stored of ["light", null]) {
      const { doc, tags, classes } = fakeDom(1);
      runInit(doc, stored);
      expect(classes.has("dark")).toBe(false);
      expect(tags[0].content).toBe(THEME_COLORS.light);
    }
  });

  it("creates the tag when the page has none", () => {
    const { doc, tags } = fakeDom(0);
    runInit(doc, "dark");
    expect(tags).toHaveLength(1);
    expect(tags[0].content).toBe(THEME_COLORS.dark);
  });
});

describe("switching theme", () => {
  it("updates the class and the colour both ways, and stores the choice", () => {
    const { doc, tags, classes } = fakeDom(1);
    const store: Record<string, string> = {};
    (globalThis as any).document = doc;
    (globalThis as any).window = {
      localStorage: { setItem: (k: string, v: string) => (store[k] = v) },
      dispatchEvent: () => true,
    };
    setTheme("dark");
    expect(classes.has("dark")).toBe(true);
    expect(tags[0].content).toBe(THEME_COLORS.dark);
    expect(store["watchlist-theme"]).toBe("dark");
    setTheme("light");
    expect(classes.has("dark")).toBe(false);
    expect(tags[0].content).toBe(THEME_COLORS.light);
  });

  it("applyThemeClass keeps the tag in step too", () => {
    const { doc, tags } = fakeDom(2);
    (globalThis as any).document = doc;
    applyThemeClass("dark");
    expect(tags.map((t) => t.content)).toEqual([THEME_COLORS.dark, THEME_COLORS.dark]);
  });
});
