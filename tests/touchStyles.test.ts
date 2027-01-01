import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import postcss from "postcss";
import tailwind from "tailwindcss";
import config from "../tailwind.config";
import { blurAfterPointerClick } from "@/lib/pointerBlur";

async function compile(markup: string): Promise<string> {
  const result = await postcss([
    tailwind({ ...config, content: [{ raw: markup, extension: "html" }] }),
  ]).process("@tailwind utilities;", { from: undefined });
  return result.css;
}

describe("hover styles only apply where hover exists", () => {
  it("wraps hover: utilities in a hover media query", async () => {
    const css = await compile('<div class="hover:bg-brand-100 hover:border-brand-700 hover:text-brand-500"></div>');
    expect(css).toMatch(/@media \(hover: ?hover\)/);
    // Every :hover selector sits inside that media query, none at the top level.
    const root = postcss.parse(css);
    let bare = 0;
    root.walkRules((rule) => {
      if (!rule.selector.includes(":hover")) return;
      const parent = rule.parent;
      const gated = parent && parent.type === "atrule" && /hover:\s*hover/.test((parent as postcss.AtRule).params);
      if (!gated) bare++;
    });
    expect(bare).toBe(0);
  });

  it("gates group-hover too", async () => {
    const css = await compile('<div class="group"><span class="group-hover:scale-105"></span></div>');
    expect(css).toMatch(/@media \(hover: ?hover\)/);
  });

  it("does not gate focus-visible", async () => {
    const css = await compile('<button class="focus-visible:ring-2"></button>');
    expect(css).not.toMatch(/@media \(hover/);
    expect(css).toContain(":focus-visible");
  });
});

describe("focus styles", () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(tsx|ts|css)$/.test(name)) out.push(p);
    }
    return out;
  }

  it("uses focus-visible, never a plain focus: utility or :focus rule", () => {
    const offenders: string[] = [];
    for (const file of walk("src")) {
      const text = readFileSync(file, "utf8");
      if (/(^|[\s"'`])(dark:)?focus:/m.test(text)) offenders.push(file);
      if (/:focus(?!-visible|-within)/.test(text) && file.endsWith(".css")) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("keeps a clear keyboard focus outline", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.focus-ring:focus-visible\s*\{[^}]*outline:\s*2px solid/);
  });
});

describe("blurAfterPointerClick", () => {
  it("blurs after a mouse or touch click", () => {
    const blur = vi.fn();
    blurAfterPointerClick({ detail: 1, currentTarget: { blur } as unknown as HTMLElement });
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it("keeps focus after keyboard activation", () => {
    const blur = vi.fn();
    blurAfterPointerClick({ detail: 0, currentTarget: { blur } as unknown as HTMLElement });
    expect(blur).not.toHaveBeenCalled();
  });
});

describe("tap-to-change buttons use the blur helper", () => {
  const files = [
    "NextEpisodeCard", "EpisodeList", "EpisodeWatchToggle", "ReactionBar",
    "ShowActions", "DiscoverCard", "RatingStars",
  ];
  it.each(files)("%s", (name) => {
    const text = readFileSync(`src/components/${name}.tsx`, "utf8");
    expect(text).toContain("blurAfterPointerClick");
  });
});
