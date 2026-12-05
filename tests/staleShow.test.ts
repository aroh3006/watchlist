import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/metadata/index", () => ({ getMetadataProvider: () => ({}) }));

import { looksStale } from "@/lib/metadata/sync";

const NOW = new Date("2026-12-05T12:00:00Z").getTime();
const day = 24 * 60 * 60 * 1000;

describe("looksStale", () => {
  it("is false when every season has episodes with real titles", () => {
    const episodes = [{ title: "Pilot", airDate: new Date(NOW - 10 * day) }];
    expect(looksStale(episodes, [{ episodeCount: 8 }], NOW)).toBe(false);
  });

  it("is true for a season that exists with no episodes (a season TMDB listed before it had episode data)", () => {
    const episodes = [{ title: "Pilot", airDate: new Date(NOW - 400 * day) }];
    expect(looksStale(episodes, [{ episodeCount: 8 }, { episodeCount: 0 }], NOW)).toBe(true);
  });

  it("is true for an aired episode that still has a placeholder title", () => {
    const episodes = [{ title: "Episode 3", airDate: new Date(NOW - day) }];
    expect(looksStale(episodes, [{ episodeCount: 8 }], NOW)).toBe(true);
  });

  it("ignores a placeholder title on an episode that has not aired yet", () => {
    const episodes = [{ title: "Episode 3", airDate: new Date(NOW + 7 * day) }];
    expect(looksStale(episodes, [{ episodeCount: 8 }], NOW)).toBe(false);
  });

  it("is false for a show with no seasons yet", () => {
    expect(looksStale([], [], NOW)).toBe(false);
  });
});
