import { prisma } from "@/lib/prisma";
import { getMetadataProvider } from "./index";
import type { MetaEpisode } from "./types";

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

async function ensureGenre(name: string) {
  const slug = slugify(name);
  return prisma.genre.upsert({ where: { name }, update: {}, create: { name, slug } });
}

async function ensurePerson(name: string, imageUrl?: string) {
  const slug = slugify(name);
  return prisma.person.upsert({
    where: { slug },
    update: imageUrl ? { imageUrl } : {},
    create: { name, slug, imageUrl },
  });
}

/**
 * Fields written to an existing episode row on refresh. The still image is
 * only included when the provider returned one, so a refresh that finds no
 * image can never blank out an image that is already stored.
 */
export function episodeRefreshData(ep: MetaEpisode) {
  return {
    title: ep.title,
    overview: ep.overview,
    runtime: ep.runtime,
    airDate: ep.airDate ? new Date(ep.airDate) : null,
    voteAverage: ep.voteAverage,
    ...(ep.imageUrl ? { imageUrl: ep.imageUrl } : {}),
  };
}

/**
 * Idempotently materializes a provider's show detail into Watchlist's own
 * tables, recording the provider's id in ExternalId so re-imports and
 * cross-provider matching stay stable. Called on demand when a user adds a
 * show discovered through search/discover that isn't in the DB yet.
 *
 * With forceRefresh on an already-synced show, this skips straight to
 * re-upserting season/episode rows only (title, overview, runtime, airDate,
 * imageUrl, voteAverage) and stamps lastSyncedAt. It deliberately does not
 * touch genres or cast on refresh, those are written with create() further
 * down and re-running that would duplicate rows.
 */
export async function ensureShowSynced(
  provider: string,
  externalId: string,
  opts?: { forceRefresh?: boolean }
): Promise<string> {
  const existing = await prisma.externalId.findUnique({
    where: { provider_entityType_externalId: { provider, entityType: "SHOW", externalId } },
  });
  if (existing?.showId && !opts?.forceRefresh) return existing.showId;

  const metaProvider = getMetadataProvider();
  const detail = await metaProvider.getShow(externalId);
  if (!detail) throw new Error("Show not found in metadata provider");

  if (existing?.showId) {
    for (const season of detail.seasons) {
      const seasonRow = await prisma.season.upsert({
        where: { showId_seasonNumber: { showId: existing.showId, seasonNumber: season.seasonNumber } },
        update: {},
        create: {
          showId: existing.showId,
          seasonNumber: season.seasonNumber,
          title: season.title,
          overview: season.overview,
          posterUrl: season.posterUrl,
          airDate: season.airDate ? new Date(season.airDate) : null,
        },
      });
      for (const ep of season.episodes) {
        await prisma.episode.upsert({
          where: { seasonId_episodeNumber: { seasonId: seasonRow.id, episodeNumber: ep.episodeNumber } },
          update: episodeRefreshData(ep),
          create: {
            seasonId: seasonRow.id,
            showId: existing.showId,
            episodeNumber: ep.episodeNumber,
            title: ep.title,
            overview: ep.overview,
            runtime: ep.runtime,
            airDate: ep.airDate ? new Date(ep.airDate) : null,
            imageUrl: ep.imageUrl,
            voteAverage: ep.voteAverage,
          },
        });
      }
    }
    await prisma.externalId.update({ where: { id: existing.id }, data: { lastSyncedAt: new Date() } });
    return existing.showId;
  }

  const slug = slugify(detail.title) + (provider !== "local" ? `-${provider}-${externalId}` : "");
  const show = await prisma.show.upsert({
    where: { slug },
    update: {},
    create: {
      title: detail.title,
      originalTitle: detail.originalTitle,
      slug,
      description: detail.description,
      status: (detail.status as string) ?? "RETURNING",
      firstAirDate: detail.firstAirDate ? new Date(detail.firstAirDate) : null,
      lastAirDate: detail.lastAirDate ? new Date(detail.lastAirDate) : null,
      episodeRuntime: detail.episodeRuntime,
      language: detail.language,
      country: detail.country,
      posterUrl: detail.posterUrl,
      backdropUrl: detail.backdropUrl,
      popularity: detail.popularity ?? 0,
      voteAverage: detail.voteAverage,
    },
  });

  await prisma.externalId.upsert({
    where: { provider_entityType_externalId: { provider, entityType: "SHOW", externalId } },
    update: { showId: show.id },
    create: { provider, entityType: "SHOW", externalId, showId: show.id },
  });
  if (detail.externalIds) {
    for (const [p, id] of Object.entries(detail.externalIds)) {
      await prisma.externalId.upsert({
        where: { provider_entityType_externalId: { provider: p, entityType: "SHOW", externalId: id } },
        update: { showId: show.id },
        create: { provider: p, entityType: "SHOW", externalId: id, showId: show.id },
      });
    }
  }

  for (const g of detail.genres ?? []) {
    const genre = await ensureGenre(g.name);
    await prisma.showGenre.upsert({
      where: { showId_genreId: { showId: show.id, genreId: genre.id } },
      update: {},
      create: { showId: show.id, genreId: genre.id },
    });
  }

  for (const [i, c] of (detail.cast ?? []).entries()) {
    const person = await ensurePerson(c.person.name, c.person.imageUrl);
    let characterId: string | undefined;
    if (c.character) {
      const character = await prisma.character.create({ data: { name: c.character } });
      characterId = character.id;
    }
    await prisma.showCast.create({
      data: { showId: show.id, personId: person.id, characterId, role: c.role, billingOrder: c.billingOrder ?? i },
    });
  }

  for (const season of detail.seasons) {
    const seasonRow = await prisma.season.upsert({
      where: { showId_seasonNumber: { showId: show.id, seasonNumber: season.seasonNumber } },
      update: {},
      create: {
        showId: show.id,
        seasonNumber: season.seasonNumber,
        title: season.title,
        overview: season.overview,
        posterUrl: season.posterUrl,
        airDate: season.airDate ? new Date(season.airDate) : null,
      },
    });
    for (const ep of season.episodes) {
      await prisma.episode.upsert({
        where: { seasonId_episodeNumber: { seasonId: seasonRow.id, episodeNumber: ep.episodeNumber } },
        update: {},
        create: {
          seasonId: seasonRow.id,
          showId: show.id,
          episodeNumber: ep.episodeNumber,
          title: ep.title,
          overview: ep.overview,
          runtime: ep.runtime,
          airDate: ep.airDate ? new Date(ep.airDate) : null,
          imageUrl: ep.imageUrl,
          voteAverage: ep.voteAverage,
        },
      });
    }
  }

  return show.id;
}

export async function ensureMovieSynced(provider: string, externalId: string): Promise<string> {
  const existing = await prisma.externalId.findUnique({
    where: { provider_entityType_externalId: { provider, entityType: "MOVIE", externalId } },
  });
  if (existing?.movieId) return existing.movieId;

  const metaProvider = getMetadataProvider();
  const detail = await metaProvider.getMovie(externalId);
  if (!detail) throw new Error("Movie not found in metadata provider");

  const slug = slugify(detail.title) + (provider !== "local" ? `-${provider}-${externalId}` : "");
  const movie = await prisma.movie.upsert({
    where: { slug },
    update: {},
    create: {
      title: detail.title,
      originalTitle: detail.originalTitle,
      slug,
      synopsis: detail.synopsis,
      releaseDate: detail.releaseDate ? new Date(detail.releaseDate) : null,
      runtime: detail.runtime,
      language: detail.language,
      country: detail.country,
      posterUrl: detail.posterUrl,
      backdropUrl: detail.backdropUrl,
      popularity: detail.popularity ?? 0,
      voteAverage: detail.voteAverage,
    },
  });

  await prisma.externalId.upsert({
    where: { provider_entityType_externalId: { provider, entityType: "MOVIE", externalId } },
    update: { movieId: movie.id },
    create: { provider, entityType: "MOVIE", externalId, movieId: movie.id },
  });
  if (detail.externalIds) {
    for (const [p, id] of Object.entries(detail.externalIds)) {
      await prisma.externalId.upsert({
        where: { provider_entityType_externalId: { provider: p, entityType: "MOVIE", externalId: id } },
        update: { movieId: movie.id },
        create: { provider: p, entityType: "MOVIE", externalId: id, movieId: movie.id },
      });
    }
  }

  for (const g of detail.genres ?? []) {
    const genre = await ensureGenre(g.name);
    await prisma.movieGenre.upsert({
      where: { movieId_genreId: { movieId: movie.id, genreId: genre.id } },
      update: {},
      create: { movieId: movie.id, genreId: genre.id },
    });
  }

  for (const [i, c] of (detail.cast ?? []).entries()) {
    const person = await ensurePerson(c.person.name, c.person.imageUrl);
    let characterId: string | undefined;
    if (c.character) {
      const character = await prisma.character.create({ data: { name: c.character } });
      characterId = character.id;
    }
    await prisma.movieCast.create({
      data: { movieId: movie.id, personId: person.id, characterId, role: c.role, billingOrder: c.billingOrder ?? i },
    });
  }

  return movie.id;
}

const REFRESH_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const PLACEHOLDER_TITLE = /^Episode \d+$/;
const ENDED_STATUSES = new Set(["ENDED", "CANCELLED"]);

// How long after an episode airs the provider is given to publish its still.
// A sync that ran inside this window may have missed the image, so an aired
// episode without one keeps the show eligible for a refresh until a sync has
// run after the window. That caps the retries for an image the provider never
// gets, instead of refreshing on every cooldown forever.
const STILL_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * True when a show's stored data looks behind its provider:
 * - an aired episode still has a placeholder title,
 * - a season exists with no episodes at all (a season TMDB listed before it
 *   had episode data, which the placeholder check cannot see because there is
 *   no episode row to inspect), or
 * - an aired episode has no still image and the last sync ran before the
 *   grace period after its air date ended (or there has been no sync).
 */
export function looksStale(
  episodes: { title: string; airDate: Date | null; imageUrl: string | null }[],
  seasons: { episodeCount: number }[],
  now: number,
  lastSyncedAt: Date | null = null
): boolean {
  const hasStalePlaceholder = episodes.some(
    (ep) => ep.airDate !== null && ep.airDate.getTime() <= now && PLACEHOLDER_TITLE.test(ep.title)
  );
  const hasEmptySeason = seasons.some((s) => s.episodeCount === 0);
  const hasMissingStill = episodes.some(
    (ep) =>
      !ep.imageUrl &&
      ep.airDate !== null &&
      ep.airDate.getTime() <= now &&
      (lastSyncedAt === null || lastSyncedAt.getTime() < ep.airDate.getTime() + STILL_GRACE_MS)
  );
  return hasStalePlaceholder || hasEmptySeason || hasMissingStill;
}

/**
 * Refresh-on-view for episode data: TMDB fills in real episode titles and
 * still images progressively as episodes approach or pass their air date,
 * but the initial add only ever pulls whatever TMDB has at that moment.
 * Called from a show's detail page on every load; it is a cheap no-op unless
 * the show actually looks stale, so it is safe to call unconditionally.
 */
export async function refreshShowIfStale(showId: string): Promise<boolean> {
  const show = await prisma.show.findUnique({
    where: { id: showId },
    select: {
      status: true,
      episodes: { select: { title: true, airDate: true, imageUrl: true } },
      seasons: { select: { _count: { select: { episodes: true } } } },
      externalIds: { where: { provider: "tmdb", entityType: "SHOW" } },
    },
  });
  if (!show || ENDED_STATUSES.has(show.status)) return false;

  const tmdbId = show.externalIds[0];
  if (!tmdbId) return false;

  const now = Date.now();
  const seasonCounts = show.seasons.map((s) => ({ episodeCount: s._count.episodes }));
  if (!looksStale(show.episodes, seasonCounts, now, tmdbId.lastSyncedAt)) return false;

  if (tmdbId.lastSyncedAt && now - tmdbId.lastSyncedAt.getTime() < REFRESH_COOLDOWN_MS) return false;

  console.log(`[metadata] refreshing stale episode data for show ${showId} from tmdb`);
  await ensureShowSynced("tmdb", tmdbId.externalId, { forceRefresh: true });
  return true;
}
