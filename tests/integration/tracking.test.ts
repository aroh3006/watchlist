import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { markEpisodeWatched, markShowWatched, getShowProgress } from "@/lib/tracking";
import { TEST_DB_AVAILABLE } from "../support/status";
import { deleteOwnedRows } from "../support/cleanup";

/**
 * Integration tests against the guarded database (see tests/support). Creates
 * an isolated test user and shows with unique names. Cleanup deletes only the
 * ids recorded here, never anything matched by name or pattern.
 */

const DAY = 24 * 60 * 60 * 1000;
const tag = `vitest_${randomBytes(4).toString("hex")}`;

let userId: string;
const userIds: string[] = [];
const showIds: string[] = [];

async function createShow(name: string, episodes: { airDate: Date | null }[]) {
  const show = await prisma.show.create({ data: { title: `Vitest ${name}`, slug: `${tag}-${name}`, status: "ENDED" } });
  showIds.push(show.id);
  const season = await prisma.season.create({ data: { showId: show.id, seasonNumber: 1 } });
  const created = await Promise.all(
    episodes.map((e, i) =>
      prisma.episode.create({
        data: { seasonId: season.id, showId: show.id, episodeNumber: i + 1, title: `Ep ${i + 1}`, runtime: 30, airDate: e.airDate },
      })
    )
  );
  return { showId: show.id, episodeIds: created.map((e) => e.id) };
}

describe.skipIf(!TEST_DB_AVAILABLE)("episode watch tracking", () => {
  let showId: string;
  let episodeIds: string[] = [];

  beforeAll(async () => {
    const user = await prisma.user.create({ data: { email: `${tag}@example.test`, username: tag, passwordHash: "x" } });
    userId = user.id;
    userIds.push(user.id);
    // "Next episode" only offers episodes that have aired, so these all aired in the past.
    const aired = [3, 2, 1].map((d) => ({ airDate: new Date(Date.now() - d * DAY) }));
    ({ showId, episodeIds } = await createShow("main", aired));
  });

  afterAll(async () => {
    await deleteOwnedRows(prisma, { userIds, showIds });
  });

  it("marking an episode watched creates exactly one watch event", async () => {
    await markEpisodeWatched(userId, episodeIds[0]);
    const count = await prisma.episodeWatch.count({ where: { userId, episodeId: episodeIds[0] } });
    expect(count).toBe(1);
  });

  it("updates show progress after marking an episode watched", async () => {
    const progress = await getShowProgress(userId, showId);
    expect(progress.watchedEpisodes).toBe(1);
    expect(progress.totalEpisodes).toBe(3);
    expect(progress.nextEpisode?.id).toBe(episodeIds[1]);
  });

  it("does not offer an unaired or undated episode as next, but still counts it", async () => {
    const { showId: otherShow, episodeIds: ids } = await createShow("unaired", [
      { airDate: new Date(Date.now() - 2 * DAY) },
      { airDate: new Date(Date.now() + 7 * DAY) },
      { airDate: null },
    ]);

    let progress = await getShowProgress(userId, otherShow);
    expect(progress.totalEpisodes).toBe(3);
    expect(progress.nextEpisode?.id).toBe(ids[0]);

    await markEpisodeWatched(userId, ids[0]);
    progress = await getShowProgress(userId, otherShow);
    expect(progress.watchedEpisodes).toBe(1);
    expect(progress.nextEpisode).toBeNull();
  });

  it("cleanup removes only the rows it is given and leaves other rows alone", async () => {
    // A bystander row this test also creates, which is not passed to the cleanup below.
    const bystander = await prisma.show.create({ data: { title: "Vitest bystander", slug: `${tag}-bystander`, status: "ENDED" } });
    const owned = await prisma.show.create({ data: { title: "Vitest owned", slug: `${tag}-owned`, status: "ENDED" } });
    try {
      await deleteOwnedRows(prisma, { showIds: [owned.id] });
      expect(await prisma.show.findUnique({ where: { id: owned.id } })).toBeNull();
      expect(await prisma.show.findUnique({ where: { id: bystander.id } })).not.toBeNull();
      // The main show and user of this file are untouched too.
      expect(await prisma.show.findUnique({ where: { id: showId } })).not.toBeNull();
      expect(await prisma.user.findUnique({ where: { id: userId } })).not.toBeNull();
    } finally {
      await deleteOwnedRows(prisma, { showIds: [bystander.id, owned.id] });
    }
  });

  it("marking the whole show watched completes every episode idempotently", async () => {
    await markShowWatched(userId, showId);
    await markShowWatched(userId, showId); // second call must not duplicate

    const watches = await prisma.episodeWatch.findMany({ where: { userId, episode: { showId } } });
    expect(watches).toHaveLength(3);

    const userShow = await prisma.userShow.findUnique({ where: { userId_showId: { userId, showId } } });
    expect(userShow?.status).toBe("COMPLETED");
  });
});
