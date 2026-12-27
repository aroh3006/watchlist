import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/metadata/index", () => ({ getMetadataProvider: () => ({}) }));

import { episodeRefreshData } from "@/lib/metadata/sync";
import { firstImage } from "@/lib/images";

const base = { externalId: "1", seasonNumber: 3, episodeNumber: 3, title: "Real title" };

describe("episodeRefreshData", () => {
  it("sets the still image when the provider returns one", () => {
    const data = episodeRefreshData({ ...base, imageUrl: "https://img/new.jpg" });
    expect(data.imageUrl).toBe("https://img/new.jpg");
  });

  it("leaves the stored image alone when the provider returns none", () => {
    const data = episodeRefreshData({ ...base });
    expect("imageUrl" in data).toBe(false);
  });

  it("does not write an empty string over a stored image", () => {
    const data = episodeRefreshData({ ...base, imageUrl: "" });
    expect("imageUrl" in data).toBe(false);
  });

  it("still refreshes the other fields", () => {
    const data = episodeRefreshData({ ...base, overview: "text", runtime: 40, airDate: "2026-11-27" });
    expect(data.title).toBe("Real title");
    expect(data.overview).toBe("text");
    expect(data.runtime).toBe(40);
    expect(data.airDate).toEqual(new Date("2026-11-27"));
  });
});

describe("firstImage", () => {
  it("prefers the episode still", () => {
    expect(firstImage("still", "backdrop", "poster")).toBe("still");
  });

  it("falls back to the backdrop, then the poster", () => {
    expect(firstImage(null, "backdrop", "poster")).toBe("backdrop");
    expect(firstImage(null, null, "poster")).toBe("poster");
    expect(firstImage("", "  ", "poster")).toBe("poster");
  });

  it("returns null when nothing exists so the placeholder shows", () => {
    expect(firstImage(null, undefined, "")).toBeNull();
  });
});
