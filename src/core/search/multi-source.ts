import PQueue from 'p-queue'
import { errMsg } from '@/core/validation'
import { computeNameRelevance } from './relevance'

export type SearchSource = {
  id: string
  name: string
  available: boolean
  stability?: 'stable' | 'experimental'
  search(query: string, limit: number): Promise<SearchResult[]>
}

export type SearchResult = {
  name: string
  mbid?: string
  /** MusicBrainz's note telling same-named artists apart. */
  disambiguation?: string
  images: { url: string; source: string }[]
  genres: string[]
  popularity?: number
  listeners?: number
  sourceId: string
  sourceUrl?: string
  externalId?: string
}

export type MergedSearchResult = {
  name: string
  mbid?: string
  disambiguation?: string
  images: { url: string; source: string }[]
  genres: string[]
  popularity?: number
  listeners?: number
  sources: { id: string; url?: string; externalId?: string }[]
  inLibrary: boolean
  inRecommendations: boolean
}

type SearchOptions = {
  limit?: number
  libraryMbids?: Set<string>
  recMbids?: Set<string>
}

const SOURCE_TIMEOUT_MS = 5000

function popularityTieBreaker(result: MergedSearchResult): number {
  const popularity = result.popularity ?? 0
  const listeners = result.listeners ?? 0
  const normalizedListeners = listeners > 0 ? Math.log10(listeners + 1) : 0
  const sourceConfidence = result.sources.length * 10
  const imageBonus = result.images.length > 0 ? 2 : 0
  return popularity + normalizedListeners + sourceConfidence + imageBonus
}

function mergeInto(target: MergedSearchResult, extra: MergedSearchResult): void {
  if (!target.disambiguation && extra.disambiguation) target.disambiguation = extra.disambiguation
  const urls = new Set(target.images.map((i) => i.url))
  for (const img of extra.images) if (!urls.has(img.url)) target.images.push(img)
  for (const g of extra.genres) if (!target.genres.includes(g)) target.genres.push(g)
  if (extra.popularity !== undefined) {
    target.popularity = Math.max(target.popularity ?? 0, extra.popularity)
  }
  if (extra.listeners !== undefined) {
    target.listeners = Math.max(target.listeners ?? 0, extra.listeners)
  }
  for (const src of extra.sources) {
    if (!target.sources.some((s) => s.id === src.id)) target.sources.push(src)
  }
  target.inLibrary = target.inLibrary || extra.inLibrary
  target.inRecommendations = target.inRecommendations || extra.inRecommendations
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Search source timed out after ${ms}ms`)), ms),
    ),
  ])
}

export async function multiSourceSearch(
  query: string,
  sources: SearchSource[],
  opts?: SearchOptions,
): Promise<MergedSearchResult[]> {
  const limit = opts?.limit ?? 20
  const libraryMbids = opts?.libraryMbids ?? new Set<string>()
  const recMbids = opts?.recMbids ?? new Set<string>()

  const availableSources = sources.filter((s) => s.available)
  if (availableSources.length === 0) return []

  const queue = new PQueue({ concurrency: 3 })

  const allResults: SearchResult[] = []

  await Promise.all(
    availableSources.map((source) =>
      queue.add(async () => {
        try {
          const results = await withTimeout(source.search(query, limit), SOURCE_TIMEOUT_MS)
          allResults.push(...results)
        } catch (err: unknown) {
          console.warn(`[search] source "${source.id}" failed:`, errMsg(err))
        }
      }),
    ),
  )

  // Merge results: key by MBID when available, lowercase-trimmed name as fallback
  const byKey = new Map<string, MergedSearchResult>()

  for (const result of allResults) {
    const key = result.mbid ?? `name:${result.name.toLowerCase().trim()}`

    const existing = byKey.get(key)
    if (existing) {
      if (!existing.disambiguation && result.disambiguation) {
        existing.disambiguation = result.disambiguation
      }
      // Merge images (deduplicate by url)
      const existingUrls = new Set(existing.images.map((i) => i.url))
      for (const img of result.images) {
        if (!existingUrls.has(img.url)) {
          existing.images.push(img)
          existingUrls.add(img.url)
        }
      }
      // Merge genres (deduplicate)
      const existingGenres = new Set(existing.genres)
      for (const g of result.genres) {
        if (!existingGenres.has(g)) {
          existing.genres.push(g)
          existingGenres.add(g)
        }
      }
      // Take highest popularity/listeners
      if (result.popularity !== undefined) {
        existing.popularity =
          existing.popularity === undefined
            ? result.popularity
            : Math.max(existing.popularity, result.popularity)
      }
      if (result.listeners !== undefined) {
        existing.listeners =
          existing.listeners === undefined
            ? result.listeners
            : Math.max(existing.listeners, result.listeners)
      }
      // Add source entry if not already present
      if (!existing.sources.some((s) => s.id === result.sourceId)) {
        existing.sources.push({
          id: result.sourceId,
          url: result.sourceUrl,
          externalId: result.externalId,
        })
      }
    } else {
      const merged: MergedSearchResult = {
        name: result.name,
        mbid: result.mbid,
        ...(result.disambiguation ? { disambiguation: result.disambiguation } : {}),
        images: [...result.images],
        genres: [...result.genres],
        popularity: result.popularity,
        listeners: result.listeners,
        sources: [
          {
            id: result.sourceId,
            url: result.sourceUrl,
            externalId: result.externalId,
          },
        ],
        inLibrary: result.mbid ? libraryMbids.has(result.mbid) : false,
        inRecommendations: result.mbid ? recMbids.has(result.mbid) : false,
      }
      byKey.set(key, merged)
    }
  }

  // A name-only row (source gave no MBID) duplicates an MBID row for the same artist: fold it in.
  const normalizeKey = (name: string) => name.toLowerCase().trim()
  // null marks a name shared by several MBID rows: folding there would pick an artist at random.
  const mbidRowByName = new Map<string, MergedSearchResult | null>()
  for (const row of byKey.values()) {
    if (!row.mbid) continue
    const name = normalizeKey(row.name)
    mbidRowByName.set(name, mbidRowByName.has(name) ? null : row)
  }
  for (const [key, row] of [...byKey]) {
    if (row.mbid) continue
    const target = mbidRowByName.get(normalizeKey(row.name))
    if (!target) continue
    mergeInto(target, row)
    byKey.delete(key)
  }

  const merged = Array.from(byKey.values())

  merged.sort((a, b) => {
    const relevanceDiff = computeNameRelevance(query, b.name) - computeNameRelevance(query, a.name)
    if (relevanceDiff !== 0) return relevanceDiff

    const sourceDiff = b.sources.length - a.sources.length
    if (sourceDiff !== 0) return sourceDiff

    const popularityDiff = popularityTieBreaker(b) - popularityTieBreaker(a)
    if (popularityDiff !== 0) return popularityDiff

    return a.name.length - b.name.length
  })

  return merged.slice(0, limit)
}
