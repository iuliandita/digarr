import { type AudiodbClient, RateLimitedError } from '@/core/clients/audiodb'
import { extractImages, type ImageEntry } from '@/core/clients/image-utils'
import type { MBArtist, MBSearchResult } from '@/core/clients/musicbrainz'
import { isTransientMusicBrainzError, parseYear } from '@/core/clients/musicbrainz'
import { isSpecialPurposeArtist } from '@/core/clients/musicbrainz-special-purpose'
import type { Translator } from '@/core/i18n/translator'
import { normalizeExactName } from '@/core/text/exact-name'
import type { DiscoveredArtist, PipelineProgress, ResolvedArtist } from '@/core/types'
import { checkPipelineCancelled, PipelineCancelledError } from './cancel'

interface MusicBrainzClient {
  lookupArtist: (mbid: string) => Promise<MBArtist>
  searchArtist: (query: string) => Promise<MBSearchResult>
  extractStreamingUrls: (
    relations: Array<{ type: string; url?: { resource: string } }>,
  ) => Record<string, string>
  getReleaseGroups?: (artistMbid: string) => Promise<
    Array<{
      id: string
      title: string
      type: string
      secondaryTypes?: string[]
      firstReleaseDate?: string
    }>
  >
}

interface LidarrLookupClient {
  lookupArtist: (term: string) => Promise<unknown[]>
}

interface FanartClient {
  getArtistImages: (mbid: string) => Promise<{ url?: string; logoUrl?: string }>
}

interface MusicinfoClient {
  lookupArtistImages: (mbid: string) => Promise<{ url?: string; logoUrl?: string }>
}

/** Fraction of discovery genres found in MB tags. Returns -1 when either list is empty (no data). */
function genreOverlapScore(discoveryGenres: string[], mbTags: Array<{ name: string }>): number {
  if (discoveryGenres.length === 0 || mbTags.length === 0) return -1
  const mbGenres = new Set(mbTags.map((t) => t.name.toLowerCase()))
  const matches = discoveryGenres.filter((g) => mbGenres.has(g.toLowerCase()))
  return matches.length / discoveryGenres.length
}

export function prefilterArtistCandidates(
  discovered: DiscoveredArtist[],
  excludedMbids: Set<string>,
  promoteSuggestedAlbums = false,
): DiscoveredArtist[] {
  // Preserve the whole discovery group when any source can promote it to an album.
  const promotable = new Set(
    discovered
      .filter((d) => promoteSuggestedAlbums && d.suggestedAlbum && !d.releaseGroupMbid)
      .map((d) => d.mbid)
      .filter((mbid): mbid is string => Boolean(mbid)),
  )
  return discovered.filter(
    (d) => d.releaseGroupMbid || !d.mbid || promotable.has(d.mbid) || !excludedMbids.has(d.mbid),
  )
}

export async function resolve(
  discovered: DiscoveredArtist[],
  mb: MusicBrainzClient,
  onProgress?: (progress: PipelineProgress) => void,
  lidarr?: LidarrLookupClient | null,
  fanart?: FanartClient | null,
  musicinfo?: MusicinfoClient | null,
  t?: Translator,
  audiodb?: AudiodbClient | null,
  promoteSuggestedAlbums = false,
  signal?: AbortSignal,
  reservedArtistMbids: Set<string> = new Set(),
): Promise<ResolvedArtist[]> {
  // Album-kind discoveries (gap-fill / release-radar) carry a releaseGroupMbid and
  // must each resolve to their OWN recommendation -- one per release group, even
  // when several share an artist. They skip the artist-dedup grouping below.
  const eligible = discovered.filter((d) => !isSpecialPurposeArtist(d.mbid))
  const albumDiscovered = eligible.filter((d) => d.releaseGroupMbid)
  const artistDiscovered = eligible.filter((d) => !d.releaseGroupMbid)

  // Group artist-kind by MBID (if known) then by name, to deduplicate
  const byMbid = new Map<string, DiscoveredArtist[]>()
  const byName = new Map<string, DiscoveredArtist[]>()

  for (const artist of artistDiscovered) {
    if (artist.mbid) {
      const key = artist.mbid
      const existing = byMbid.get(key) ?? []
      existing.push(artist)
      byMbid.set(key, existing)
    } else {
      const key = normalizeExactName(artist.name)
      const existing = byName.get(key) ?? []
      existing.push(artist)
      byName.set(key, existing)
    }
  }

  // Group album-kind by release group: one resolved rec per release group.
  const byReleaseGroup = new Map<string, DiscoveredArtist[]>()
  for (const d of albumDiscovered) {
    const key = d.releaseGroupMbid as string
    const existing = byReleaseGroup.get(key) ?? []
    existing.push(d)
    byReleaseGroup.set(key, existing)
  }

  // A source that only knows the name joins the one MBID group with that name, so both still
  // count toward consensus without a name search.
  const nameKeyByMbid = new Map<string, string>()
  const mbidsPerName = new Map<string, number>()
  for (const [mbid, [first]] of byMbid) {
    const key = normalizeExactName(first?.name ?? '')
    nameKeyByMbid.set(mbid, key)
    mbidsPerName.set(key, (mbidsPerName.get(key) ?? 0) + 1)
  }

  let total = byMbid.size + byName.size + byReleaseGroup.size
  let current = 0
  const pending: Array<Promise<ResolvedArtist | null>> = []
  const images = new Map<string, ReturnType<typeof fetchArtistImage>>()
  let activeImages = 0
  const imageWaiters: Array<() => void> = []
  function getImage(artist: MBArtist): ReturnType<typeof fetchArtistImage> {
    const cached = images.get(artist.id)
    if (cached) return cached
    const result = (async () => {
      if (activeImages >= 4) await new Promise<void>((resume) => imageWaiters.push(resume))
      else activeImages++
      try {
        if (signal?.aborted) throw new PipelineCancelledError()
        return await fetchArtistImage(artist.id, artist.name, audiodb, lidarr, fanart, musicinfo)
      } finally {
        const resume = imageWaiters.shift()
        if (resume) resume()
        else activeImages--
      }
    })()
    void result.catch(() => {})
    images.set(artist.id, result)
    return result
  }
  function enqueue(artist: MBArtist, discoveries: DiscoveredArtist[]) {
    if (signal?.aborted) throw new PipelineCancelledError()
    if (isSpecialPurposeArtist(artist.id)) return
    pending.push(
      buildResolvedArtist(artist, discoveries, mb, getImage(artist), promoteSuggestedAlbums).catch(
        () => null,
      ),
    )
  }

  const lookups = new Map<string, Promise<MBArtist | null>>()
  const transientMbids = new Set<string>()
  const deferred: Array<(retry: boolean) => Promise<void>> = []
  function lookup(mbid: string) {
    checkPipelineCancelled(signal)
    const cached = lookups.get(mbid)
    if (cached) return cached
    const result = mb.lookupArtist(mbid).catch((error) => {
      if (error instanceof PipelineCancelledError) throw error
      if (!isTransientMusicBrainzError(error)) return null
      transientMbids.add(mbid)
      throw error
    })
    lookups.set(mbid, result)
    return result
  }

  async function attempt(task: (retry: boolean) => Promise<void>, retry = false) {
    checkPipelineCancelled(signal)
    try {
      await task(retry)
    } catch (error) {
      checkPipelineCancelled(signal)
      if (error instanceof PipelineCancelledError) throw error
      if (!retry && isTransientMusicBrainzError(error)) deferred.push(task)
    }
  }

  async function resolveById(mbid: string, discoveries: DiscoveredArtist[]) {
    await attempt(async () => {
      const artist = await lookup(mbid)
      if (!artist) return
      const nameKey = nameKeyByMbid.get(mbid) ?? ''
      const namesakes = mbidsPerName.get(nameKey) === 1 ? byName.get(nameKey) : undefined
      const genres = namesakes?.flatMap((d) => d.genres ?? []) ?? []
      if (!namesakes || genreOverlapScore(genres, artist.tags ?? []) === 0) {
        enqueue(artist, discoveries)
        return
      }
      byName.delete(nameKey)
      total--
      enqueue(artist, [...discoveries, ...namesakes])
    })
  }

  onProgress?.({
    stage: 'resolve',
    current: 0,
    total,
    message: t ? t('pipeline.message.startingResolution') : 'Starting resolution',
  })

  try {
    // Resolve artists that already have MBIDs
    for (const [mbid, discoveries] of byMbid) {
      if (signal?.aborted) throw new PipelineCancelledError()
      current++
      const artistName = discoveries[0]?.name ?? mbid
      onProgress?.({
        stage: 'resolve',
        current,
        total,
        message: t
          ? t('pipeline.message.resolvingArtist', artistName)
          : `Resolving ${artistName}...`,
      })

      await resolveById(mbid, discoveries)
    }

    // Search MB for artists without MBIDs
    for (const [_nameLower, discoveries] of byName) {
      if (signal?.aborted) throw new PipelineCancelledError()
      current++
      const firstName = discoveries[0]?.name ?? ''
      onProgress?.({
        stage: 'resolve',
        current,
        total,
        message: t ? t('pipeline.message.searchingArtist', firstName) : `Searching ${firstName}...`,
      })
      if (!firstName) continue

      let searchResult: MBSearchResult | undefined
      await attempt(async (retry) => {
        searchResult ??= await mb.searchArtist(firstName)
        const discoveryGenres = discoveries.flatMap((d) => d.genres ?? [])
        const expectedName = normalizeExactName(firstName)

        let bestCandidate: MBArtist | null = null
        let bestOverlap = -Infinity
        let ambiguous = false
        let transientFailure: unknown

        for (const hit of searchResult.artists.slice(0, 5)) {
          if (
            byMbid.has(hit.id) ||
            reservedArtistMbids.has(hit.id) ||
            isSpecialPurposeArtist(hit.id)
          )
            continue
          let mbArtist: MBArtist | null
          try {
            mbArtist = await lookup(hit.id)
          } catch (error) {
            if (!isTransientMusicBrainzError(error)) throw error
            transientFailure = error
            continue
          }
          if (!mbArtist) continue

          // Genre similarity cannot establish that a search hit is the requested artist.
          const names = [mbArtist.name, ...(mbArtist.aliases ?? []).map((alias) => alias.name)]
          if (!names.some((name) => normalizeExactName(name) === expectedName)) continue
          const overlap = genreOverlapScore(discoveryGenres, mbArtist.tags ?? [])
          if (overlap > bestOverlap) {
            bestCandidate = mbArtist
            bestOverlap = overlap
            ambiguous = false
          } else if (overlap === bestOverlap && bestCandidate?.id !== mbArtist.id) {
            ambiguous = true
          }
        }

        // Give every hit a chance before picking a winner from a partial result.
        if (transientFailure && !retry) throw transientFailure

        // Skip when AI provided genres but the best MB candidate has zero overlap --
        // strong signal that the AI confused similarly-named artists (e.g. "Digital
        // Underground" vs "The Velvet Underground"). bestOverlap of -1 means MB had
        // no tags to compare, which is fine - many lesser-known artists lack tags.
        if (discoveryGenres.length > 0 && bestOverlap === 0) return

        if (!bestCandidate || ambiguous || byMbid.has(bestCandidate.id)) return
        enqueue(bestCandidate, discoveries)
        byMbid.set(bestCandidate.id, discoveries)
      })
    }

    for (const [, discoveries] of byReleaseGroup) {
      if (signal?.aborted) throw new PipelineCancelledError()
      current++
      const artistMbid = discoveries[0]?.mbid
      const albumTitle = discoveries[0]?.suggestedAlbum ?? ''
      onProgress?.({
        stage: 'resolve',
        current,
        total,
        message: t
          ? t('pipeline.message.resolvingArtist', albumTitle)
          : `Resolving ${albumTitle}...`,
      })
      if (artistMbid) await resolveById(artistMbid, discoveries)
    }

    if (deferred.length) {
      // Keep successful hits and permanent misses when re-evaluating a search or shared artist.
      for (const mbid of transientMbids) lookups.delete(mbid)
      const before = pending.length
      for (const task of deferred) await attempt(task, true)
      checkPipelineCancelled(signal)
      const recovered = pending.length - before
      console.warn(
        `[resolve] MusicBrainz retry: ${recovered} recovered, ${deferred.length - recovered} failed`,
      )
    }
  } finally {
    // Drain image work before cancellation returns to the caller.
    await Promise.all(pending)
    await Promise.allSettled(images.values())
  }
  if (signal?.aborted) throw new PipelineCancelledError()
  const resolved = (await Promise.all(pending)).filter(
    (artist): artist is ResolvedArtist => artist !== null,
  )

  onProgress?.({
    stage: 'resolve',
    current: total,
    total,
    message: t ? t('pipeline.message.resolutionComplete') : 'Resolution complete',
  })

  // Final dedup. Album-kind keys on (artist, release group) so distinct albums for
  // one artist both survive; artist-kind keys on the artist mbid as before.
  const seenKeys = new Set<string>()
  return resolved.filter((a) => {
    const key =
      a.kind === 'album' && a.releaseGroupMbid ? `${a.mbid}::${a.releaseGroupMbid}` : a.mbid
    if (seenKeys.has(key)) return false
    seenKeys.add(key)
    return true
  })
}

function normalizeTitle(title: string): string {
  return title
    .replace(/\s*\(.*\)\s*$/, '')
    .trim()
    .toLowerCase()
}

async function matchSuggestedAlbum(
  suggestedAlbum: string,
  artistMbid: string,
  mb: MusicBrainzClient,
): Promise<{
  releaseGroupId?: string
  title: string
  type?: string
  secondaryTypes?: string[]
  firstReleaseDate?: string
}> {
  if (!mb.getReleaseGroups) {
    return { title: suggestedAlbum }
  }

  try {
    const releaseGroups = await mb.getReleaseGroups(artistMbid)

    // Step 1: exact title match (case-insensitive)
    const exact = releaseGroups.find(
      (rg) => rg.title.toLowerCase() === suggestedAlbum.toLowerCase(),
    )
    if (exact) {
      return {
        releaseGroupId: exact.id,
        title: exact.title,
        type: exact.type,
        secondaryTypes: exact.secondaryTypes,
        firstReleaseDate: exact.firstReleaseDate,
      }
    }

    // Step 2: normalized match (strip parenthetical suffixes)
    const normalizedSuggestion = normalizeTitle(suggestedAlbum)
    const normalized = releaseGroups.find((rg) => normalizeTitle(rg.title) === normalizedSuggestion)
    if (normalized) {
      return {
        releaseGroupId: normalized.id,
        title: normalized.title,
        type: normalized.type,
        secondaryTypes: normalized.secondaryTypes,
        firstReleaseDate: normalized.firstReleaseDate,
      }
    }

    // Step 3: no match - return free text without releaseGroupId
    return { title: suggestedAlbum }
  } catch {
    return { title: suggestedAlbum }
  }
}

async function buildResolvedArtist(
  mbArtist: MBArtist,
  discoveries: DiscoveredArtist[],
  mb: MusicBrainzClient,
  image: ReturnType<typeof fetchArtistImage>,
  promoteSuggestedAlbums = false,
): Promise<ResolvedArtist> {
  if (isSpecialPurposeArtist(mbArtist.id)) throw new Error('Special-purpose artist')
  // Voted tags only, most-voted first, so callers can take the top few.
  const tags = (mbArtist.tags ?? [])
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((t) => t.name)
  const streamingUrls = mb.extractStreamingUrls(mbArtist.relations ?? [])

  // Album-kind: a discovery from release-radar already knows the real
  // release-group id -- use it directly and skip the lossy title match.
  const albumDiscovery = discoveries.find((d) => d.releaseGroupMbid)
  let kind: 'artist' | 'album' | undefined
  let releaseGroupMbid: string | undefined
  let releaseDate: string | undefined
  let releaseGroupTypes: ResolvedArtist['releaseGroupTypes']
  let suggestedAlbum:
    | { releaseGroupId?: string; title: string; type?: string; firstReleaseDate?: string }
    | undefined

  if (albumDiscovery?.releaseGroupMbid) {
    kind = 'album'
    releaseGroupMbid = albumDiscovery.releaseGroupMbid
    releaseDate = albumDiscovery.releaseDate
    releaseGroupTypes = albumDiscovery.releaseGroupTypes
    suggestedAlbum = {
      releaseGroupId: albumDiscovery.releaseGroupMbid,
      title: albumDiscovery.suggestedAlbum ?? '',
    }
  } else {
    // Artist-kind: recover a release-group id from the free-text AI title.
    const aiSuggestion = discoveries.find((d) => d.suggestedAlbum)?.suggestedAlbum
    const matched = aiSuggestion
      ? await matchSuggestedAlbum(aiSuggestion, mbArtist.id, mb)
      : undefined
    suggestedAlbum = matched
    // Producer C: when net-new album discovery is enabled and the title resolved
    // to a real release group, promote this to a first-class album recommendation.
    if (promoteSuggestedAlbums && matched?.releaseGroupId) {
      kind = 'album'
      releaseGroupMbid = matched.releaseGroupId
      releaseDate = matched.firstReleaseDate
      releaseGroupTypes = { primaryType: matched.type, secondaryTypes: matched.secondaryTypes }
    }
  }

  // A recording only belongs to the artist its source credited, never a same-name match.
  const recordingDiscovery =
    kind === 'album'
      ? undefined
      : discoveries.find((d) => d.recordingMbid && d.mbid === mbArtist.id)
  const suggestedRecording = recordingDiscovery?.recordingMbid
    ? { mbid: recordingDiscovery.recordingMbid, title: recordingDiscovery.recordingTitle }
    : undefined

  const imageResult = await image
  return {
    mbid: mbArtist.id,
    name: mbArtist.name,
    disambiguation: mbArtist.disambiguation,
    tags,
    genres: tags,
    imageUrl: imageResult.url,
    logoUrl: imageResult.logoUrl,
    imageFailed: imageResult.failed,
    streamingUrls,
    suggestedAlbum,
    suggestedRecording,
    discoveries,
    beginYear: parseYear(mbArtist['life-span']?.begin),
    endYear: parseYear(mbArtist['life-span']?.end),
    kind,
    releaseGroupMbid,
    releaseDate,
    releaseGroupTypes,
  }
}

export async function fetchArtistImage(
  mbid: string,
  name: string,
  audiodb?: AudiodbClient | null,
  lidarr?: LidarrLookupClient | null,
  fanart?: FanartClient | null,
  musicinfo?: MusicinfoClient | null,
): Promise<{ url?: string; logoUrl?: string; failed: boolean }> {
  let audiodbCompleted = !audiodb

  // Primary: AudioDB (MBID first, then name search when MBID yields nothing).
  // A rate-limit error skips straight to the fallback chain (no name search).
  if (audiodb) {
    try {
      const byMbid = await audiodb.getArtistImages(mbid)
      if (byMbid.url) return { ...byMbid, failed: false }
      if (name) {
        const byName = await audiodb.searchArtistByName(name)
        if (byName.url) return { ...byName, failed: false }
      }
      audiodbCompleted = true
    } catch (err) {
      if (!(err instanceof RateLimitedError)) {
        console.warn(`[resolve] audiodb image lookup failed for ${mbid}:`, err)
      }
    }
  }

  // Fallback chain: Lidarr -> fanart.tv -> musicinfo.pro.
  // AudioDB stays the sequential primary above; the remaining fallbacks only
  // fire when it misses, so we run them concurrently and pick the first hit by
  // priority order (Lidarr > fanart > musicinfo) to match the old short-circuit
  // winner while shaving the tail latency of the miss case.
  type Hit = { url?: string; logoUrl?: string }
  type LookupOutcome = { hit: Hit | null; completed: boolean }
  const tasks: Array<{ priority: number; run: () => Promise<LookupOutcome> }> = []

  if (lidarr) {
    tasks.push({
      priority: 0,
      run: async () => {
        try {
          const results = await lidarr.lookupArtist(`lidarr:${mbid}`)
          const artist = results[0] as { images?: ImageEntry[] } | undefined
          if (artist?.images?.length) {
            const extracted = extractImages(artist.images)
            if (extracted.url) return { hit: extracted, completed: true }
          }
          return { hit: null, completed: true }
        } catch (err) {
          console.warn(`[resolve] Lidarr image lookup failed for ${mbid}:`, err)
          return { hit: null, completed: false }
        }
      },
    })
  }

  if (fanart) {
    tasks.push({
      priority: 1,
      run: async () => {
        try {
          const result = await fanart.getArtistImages(mbid)
          return { hit: result.url ? result : null, completed: true }
        } catch (err) {
          console.warn(`[resolve] fanart.tv image lookup failed for ${mbid}:`, err)
          return { hit: null, completed: false }
        }
      },
    })
  }

  if (musicinfo) {
    tasks.push({
      priority: 2,
      run: async () => {
        try {
          const result = await musicinfo.lookupArtistImages(mbid)
          return { hit: result.url ? result : null, completed: true }
        } catch (err) {
          console.warn(`[resolve] musicinfo image lookup failed for ${mbid}:`, err)
          return { hit: null, completed: false }
        }
      },
    })
  }

  const settled = await Promise.allSettled(tasks.map((task) => task.run()))
  const hit = tasks
    .map((task, i) => {
      const result = settled[i]
      return {
        priority: task.priority,
        value: result?.status === 'fulfilled' ? result.value.hit : null,
      }
    })
    .filter((candidate) => candidate.value?.url)
    .sort((a, b) => a.priority - b.priority)[0]

  if (hit?.value) return { ...hit.value, failed: false }

  const hasConfiguredProvider = Boolean(audiodb ?? lidarr ?? fanart ?? musicinfo)
  const allFallbacksCompleted = settled.every(
    (result) => result.status === 'fulfilled' && result.value.completed,
  )
  const completeMiss = hasConfiguredProvider && audiodbCompleted && allFallbacksCompleted

  if (!completeMiss) return { failed: false }
  return { failed: !fanart && !musicinfo }
}
