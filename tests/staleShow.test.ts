import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/metadata/index", () => ({ getMetadataProvider: () => ({}) }));

import { looksStale } from "@/lib/metadata/sync";

const NOW = new Date("2026-12-05T12:00:00Z").getTime();
const day = 24 * 60 * 60 * 1000;

describe("looksStale", () => {
  it("is false when every season has episodes with real titles", () => {
    const episodes = [{ title: "Pilot", airDate: new Date(NOW - 10 * day), imageUrl: "https://img/a.jpg" }];
    expect(looksStale(episodes, [{ episodeCount: 8 }], NOW)).toBe(false);
  });

  it("is true for a season that exists with no episodes (a season TMDB listed before it had episode data)", () => {
    const episodes = [{ title: "Pilot", airDate: new Date(NOW - 400 * day), imageUrl: "https://img/a.jpg" }];
    expect(looksStale(episodes, [{ episodeCount: 8 }, { episodeCount: 0 }], NOW)).toBe(true);
  });

  it("is true for an aired episode that still has a placeholder title", () => {
    const episodes = [{ title: "Episode 3", airDate: new Date(NOW - day), imageUrl: "https://img/a.jpg" }];
    expect(looksStale(episodes, [{ episodeCount: 8 }], NOW)).toBe(true);
  });

  it("ignores a placeholder title on an episode that has not aired yet", () => {
    const episodes = [{ title: "Episode 3", airDate: new Date(NOW + 7 * day), imageUrl: null }];
    expect(looksStale(episodes, [{ episodeCount: 8 }], NOW)).toBe(false);
  });

  it("is false for a show with no seasons yet", () => {
    expect(looksStale([], [], NOW)).toBe(false);
  });

  describe("missing still images", () => {
    const aired = new Date(NOW - 3 * day);
    const noStill = [{ title: "Real title", airDate: aired, imageUrl: null }];

    it("is true for an aired episode with no image and no recorded sync", () => {
      expect(looksStale(noStill, [{ episodeCount: 1 }], NOW)).toBe(true);
    });

    it("is true when the last sync ran soon after the episode aired", () => {
      const lastSyncedAt = new Date(aired.getTime() + day);
      expect(looksStale(noStill, [{ episodeCount: 1 }], NOW, lastSyncedAt)).toBe(true);
    });

    it("stops retrying once a sync has run after the grace period", () => {
      const lastSyncedAt = new Date(aired.getTime() + 8 * day);
      const later = aired.getTime() + 9 * day;
      expect(looksStale(noStill, [{ episodeCount: 1 }], later, lastSyncedAt)).toBe(false);
    });

    it("ignores an unaired episode with no image", () => {
      const future = [{ title: "Real title", airDate: new Date(NOW + day), imageUrl: null }];
      expect(looksStale(future, [{ episodeCount: 1 }], NOW)).toBe(false);
    });

    it("ignores an aired episode that has an image", () => {
      const ok = [{ title: "Real title", airDate: aired, imageUrl: "https://img/a.jpg" }];
      expect(looksStale(ok, [{ episodeCount: 1 }], NOW)).toBe(false);
    });
  });
});
