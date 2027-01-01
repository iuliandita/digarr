import type { DiscoverySource, ListeningActivityEntry, TopArtistEntry } from '@/core/plugins/types'
import { redactSecrets } from '@/core/providers/retry'
import type { GenreCoverage, GenreSource, TasteProfile } from '@/core/types'
import { errMsg, isValidMbid } from '@/core/validation'

type AnalyzeArtist = TopArtistEntry & { tasteWeight?: number }

export type AnalyzeOptions = {
  genreHydrator?: (
    artists: AnalyzeArtist[],
  ) => Promise<{ artists: AnalyzeArtist[]; coverage: GenreCoverage }>
  onSourceFailure?: (sourceId: string, error: string) => void
}

function preferredGenreSource(
  first: GenreSource | undefined,
  second: GenreSource | undefined,
): GenreSource | undefined {
  const priority: GenreSource[] = ['native', 'library', 'artist-cache']
  return priority.find((source) => source === first || source === second)
}

function mergeGenres(...genreLists: Array<string[] | undefined>): string[] {
  const genres = new Map<string, string>()
  for (const genre of genreLists.flatMap((list) => list ?? [])) {
    // Media metadata can carry several genre tags in one semicolon-delimited value.
    for (const fragment of genre.split(';')) {
      const normalized = fragment.normalize('NFC').trim().replace(/\s+/gu, ' ')
      if (!normalized || /^\p{Nd}+$/u.test(normalized)) continue
      const key = normalized.toLowerCase()
      if (!genres.has(key)) genres.set(key, normalized)
    }
  }
  return [...genres.values()]
}

function cleanArtistGenres<T extends TopArtistEntry>(artist: T): T {
  const genres = mergeGenres(artist.genres)
  return { ...artist, genres, genreSource: genres.length > 0 ? artist.genreSource : undefined }
}

function compareText(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0
}

function evidence(artist: TopArtistEntry): number {
  const value = artist.preferenceScore ?? artist.playCount
  return Number.isFinite(value) && value > 0 ? value : 0
}

function compareArtists(first: AnalyzeArtist, second: AnalyzeArtist): number {
  return (
    (second.tasteWeight ?? evidence(second)) - (first.tasteWeight ?? evidence(first)) ||
    compareText(first.source, second.source) ||
    compareText(first.name, second.name) ||
    compareText(first.mbid ?? '', second.mbid ?? '')
  )
}

function mergeArtistEntries(first: AnalyzeArtist, second: AnalyzeArtist): AnalyzeArtist {
  const primary = compareArtists(first, second) > 0 ? second : first
  const secondary = primary === second ? first : second
  const genres = mergeGenres(primary.genres, secondary.genres)
  return {
    ...primary,
    mbid: isValidMbid(primary.mbid)
      ? primary.mbid
      : isValidMbid(secondary.mbid)
        ? secondary.mbid
        : undefined,
    ...(genres.length > 0 ? { genres } : {}),
    genreSource: preferredGenreSource(primary.genreSource, secondary.genreSource),
  }
}

function dedupeArtists(artists: AnalyzeArtist[], ambiguousNames: Set<string>): AnalyzeArtist[] {
  const byMbid = new Map<string, AnalyzeArtist>()
  const withoutMbid: AnalyzeArtist[] = []
  for (const artist of artists) {
    const mbid = isValidMbid(artist.mbid) ? artist.mbid.toLowerCase() : undefined
    if (!mbid) withoutMbid.push({ ...artist, mbid: undefined })
    else byMbid.set(mbid, mergeArtistEntries(byMbid.get(mbid) ?? artist, artist))
  }

  const byName = new Map<string, AnalyzeArtist[]>()
  for (const artist of [...byMbid.values(), ...withoutMbid]) {
    const key = artist.name.trim().toLowerCase()
    const matches = byName.get(key) ?? []
    matches.push(artist)
    byName.set(key, matches)
  }

  return [...byName.entries()]
    .flatMap(([name, matches]) => {
      const mbids = new Set(
        matches
          .map((artist) => (isValidMbid(artist.mbid) ? artist.mbid.toLowerCase() : undefined))
          .filter(Boolean),
      )
      if (mbids.size <= 1 && !ambiguousNames.has(name)) {
        return [matches.reduce((merged, artist) => mergeArtistEntries(merged, artist))]
      }
      const unknown = matches.filter((artist) => !isValidMbid(artist.mbid))
      return [
        ...matches.filter((artist) => isValidMbid(artist.mbid)),
        ...(unknown.length > 0
          ? [unknown.reduce((merged, artist) => mergeArtistEntries(merged, artist))]
          : []),
      ]
    })
    .sort(compareArtists)
}

export async function analyze(
  sources: DiscoverySource[],
  options: AnalyzeOptions = {},
): Promise<TasteProfile> {
  // One failing source must not crash the whole pipeline run.
  const results = await Promise.allSettled(
    sources.map(async (source) => ({
      id: source.id,
      artists: await source.getTopArtists(),
      activity: source.getListeningActivity ? await source.getListeningActivity() : [],
    })),
  )

  const knownIdentities = new Map<string, Set<string>>()
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    for (const artist of result.value.artists) {
      if (!isValidMbid(artist.mbid)) continue
      const name = artist.name.trim().toLowerCase()
      const mbids = knownIdentities.get(name) ?? new Set<string>()
      mbids.add(artist.mbid.toLowerCase())
      knownIdentities.set(name, mbids)
    }
  }
  const ambiguousNames = new Set(
    [...knownIdentities].filter(([, mbids]) => mbids.size > 1).map(([name]) => name),
  )
  const allArtists: AnalyzeArtist[] = []
  let activityData: ListeningActivityEntry[] = []

  for (let i = 0; i < results.length; i++) {
    const r = results[i]
    if (r?.status !== 'fulfilled') {
      const sourceId = sources[i]?.id ?? 'unknown'
      const reason = r && r.status === 'rejected' ? r.reason : 'unknown'
      const msg = errMsg(reason)
      console.warn(`[analyze] source ${sourceId} failed: ${msg}`)
      options.onSourceFailure?.(sourceId, redactSecrets(msg))
      continue
    }
    const artists = dedupeArtists(r.value.artists.map(cleanArtistGenres), ambiguousNames)
    const max = artists.reduce((highest, artist) => Math.max(highest, evidence(artist)), 0)
    const scaledTotal =
      max > 0 ? artists.reduce((sum, artist) => sum + evidence(artist) / max, 0) : 0
    for (const artist of artists) {
      allArtists.push({
        ...artist,
        tasteWeight: scaledTotal > 0 ? evidence(artist) / max / scaledTotal : 0,
      })
    }
    // Deterministic: first fulfilled source with activity wins.
    if (activityData.length === 0 && r.value.activity.length > 0) {
      activityData = r.value.activity
    }
  }

  const dedupedArtists = dedupeArtists(allArtists, ambiguousNames)
  const genreResult = options.genreHydrator
    ? await options.genreHydrator(dedupedArtists)
    : {
        artists: dedupedArtists,
        coverage: {
          coveredArtists: dedupedArtists.filter((artist) => (artist.genres?.length ?? 0) > 0)
            .length,
          pendingArtists: dedupedArtists.filter((artist) => (artist.genres?.length ?? 0) === 0)
            .length,
          totalArtists: dedupedArtists.length,
        },
      }
  const topArtists = genreResult.artists.map(cleanArtistGenres)
  const genreCoverage = {
    ...genreResult.coverage,
    coveredArtists: topArtists.filter((artist) => (artist.genres?.length ?? 0) > 0).length,
  }

  // Aggregate genres from listening sources that carry them (e.g. Spotify).
  // Weight each genre by the sum of relative artist evidence, then
  // normalize so the highest-weight genre is 1.0. Artists with no genres are
  // skipped. Genres are lowercased to match score()'s libraryGenreSet.
  const genreWeights = new Map<string, number>()
  for (const artist of topArtists) {
    if (!artist.genres || artist.genres.length === 0) continue
    for (const key of new Set(
      artist.genres.map((genre) => genre.trim().toLowerCase()).filter(Boolean),
    )) {
      genreWeights.set(key, (genreWeights.get(key) ?? 0) + (artist.tasteWeight ?? 0))
    }
  }
  const maxWeight = genreWeights.size > 0 ? Math.max(...genreWeights.values()) : 0
  const topGenres: Array<{ name: string; weight: number }> =
    maxWeight > 0
      ? [...genreWeights.entries()]
          .map(([name, weight]) => ({ name, weight: weight / maxWeight }))
          .sort((a, b) => b.weight - a.weight || compareText(a.name, b.name))
      : []

  // Determine recentTrend from listening activity
  const recentTrend = computeRecentTrend(activityData)

  const totalListens = activityData.reduce((sum, e) => sum + e.listen_count, 0)

  return {
    topArtists: topArtists.map((a) => ({
      name: a.name,
      mbid: a.mbid,
      playCount: a.playCount,
      tasteWeight: a.tasteWeight ?? 0,
      preferenceBasis: a.preferenceBasis ?? 'source-weight',
      source: a.source,
      genres: a.genres,
      genreSource: a.genreSource,
    })),
    topGenres,
    genreCoverage,
    listeningPatterns: {
      totalListens,
      recentTrend,
    },
  }
}

function computeRecentTrend(
  activity: ListeningActivityEntry[],
): 'increasing' | 'stable' | 'decreasing' {
  if (activity.length < 2) return 'stable'

  // Compare last two periods
  const sorted = [...activity].sort((a, b) => a.from_ts - b.from_ts)
  const prev = sorted[sorted.length - 2]
  const last = sorted[sorted.length - 1]

  if (prev === undefined || last === undefined) return 'stable'

  const ratio = prev.listen_count > 0 ? last.listen_count / prev.listen_count : 1

  if (ratio > 1.1) return 'increasing'
  if (ratio < 0.9) return 'decreasing'
  return 'stable'
}
