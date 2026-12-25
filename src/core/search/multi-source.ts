import PQueue from 'p-queue'
import { errMsg } from '@/core/validation'
import { computeNameRelevance } from './relevance'

export type SearchSource = {
  id: string
  name: string
  available: boolean
  stability?: 'stable' | 'experimental'
  search(query: string, limit: number, signal?: AbortSignal): Promise<SearchResult[]>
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
  /** Internal: sum of positive MusicBrainz tag votes, for name-only folding. Never returned. */
  mbTagVotes?: number
  /**
   * Internal: highest mbTagVotes among the other same-name artists in the full MusicBrainz
   * response, including rows the source did not return; set only when such a rival exists.
   * Never returned.
   */
  mbRivalVotes?: number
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
  signal?: AbortSignal
}

const SOURCE_TIMEOUT_MS = 5000
// Sources are asked for at least this many (each may cap lower), so a small limit does not
// starve same-name folding of candidates.
const SOURCE_FETCH_FLOOR = 25
// A name-only row folds into one of several same-name MBID rows only when its MB evidence dominates.
const FOLD_VOTE_RATIO = 5
const FOLD_MIN_VOTES = 10

/** Name key for merging rows without an MBID and for same-name folding. */
export function searchNameKey(name: string): string {
  return name.toLowerCase().trim()
}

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
  for (const img of extra.images) {
    if (urls.has(img.url)) continue
    target.images.push(img)
    urls.add(img.url)
  }
  for (const g of extra.genres) if (!target.genres.includes(g)) target.genres.push(g)
  if (extra.popularity !== undefined) {
    target.popularity = Math.max(target.popularity ?? extra.popularity, extra.popularity)
  }
  if (extra.listeners !== undefined) {
    target.listeners = Math.max(target.listeners ?? extra.listeners, extra.listeners)
  }
  for (const src of extra.sources) {
    if (!target.sources.some((s) => s.id === src.id)) target.sources.push(src)
  }
  target.inLibrary = target.inLibrary || extra.inLibrary
  target.inRecommendations = target.inRecommendations || extra.inRecommendations
}

async function searchWithTimeout(
  source: SearchSource,
  query: string,
  limit: number,
  callerSignal?: AbortSignal,
): Promise<SearchResult[]> {
  callerSignal?.throwIfAborted()
  const timeout = new AbortController()
  const timer = setTimeout(
    () => timeout.abort(new Error(`Search source timed out after ${SOURCE_TIMEOUT_MS}ms`)),
    SOURCE_TIMEOUT_MS,
  )
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout.signal]) : timeout.signal
  try {
    // Raced because a source may ignore the signal.
    return await Promise.race([
      source.search(query, limit, signal),
      new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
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
          const results = await searchWithTimeout(
            source,
            query,
            Math.max(limit, SOURCE_FETCH_FLOOR),
            opts?.signal,
          )
          allResults.push(...results)
        } catch (err: unknown) {
          if (opts?.signal?.aborted) return
          console.warn(`[search] source "${source.id}" failed:`, errMsg(err))
        }
      }),
    ),
  )
  opts?.signal?.throwIfAborted()

  // Merge results: key by MBID when available, lowercase-trimmed name as fallback
  const byKey = new Map<string, MergedSearchResult>()
  const tagVotes = new Map<MergedSearchResult, number>()
  const rivalVotes = new Map<MergedSearchResult, number>()

  for (const result of allResults) {
    const key = result.mbid ?? `name:${searchNameKey(result.name)}`

    const merged: MergedSearchResult = {
      name: result.name,
      mbid: result.mbid,
      ...(result.disambiguation ? { disambiguation: result.disambiguation } : {}),
      images: [...result.images],
      genres: [...result.genres],
      popularity: result.popularity,
      listeners: result.listeners,
      sources: [{ id: result.sourceId, url: result.sourceUrl, externalId: result.externalId }],
      inLibrary: result.mbid ? libraryMbids.has(result.mbid) : false,
      inRecommendations: result.mbid ? recMbids.has(result.mbid) : false,
    }
    const existing = byKey.get(key)
    const row = existing ?? merged
    if (existing) mergeInto(existing, merged)
    else byKey.set(key, merged)
    if (result.mbTagVotes) tagVotes.set(row, Math.max(tagVotes.get(row) ?? 0, result.mbTagVotes))
    if (result.mbRivalVotes !== undefined) {
      rivalVotes.set(row, Math.max(rivalVotes.get(row) ?? 0, result.mbRivalVotes))
    }
  }

  // A name-only row (source gave no MBID) duplicates an MBID row for the same artist: fold it in.
  const mbidRowsByName = new Map<string, MergedSearchResult[]>()
  for (const row of byKey.values()) {
    if (!row.mbid) continue
    const name = searchNameKey(row.name)
    mbidRowsByName.set(name, [...(mbidRowsByName.get(name) ?? []), row])
  }
  // Several same-name artists: fold only into one with clearly dominant MB tag votes. The
  // runner-up includes same-name MB artists the source cut from its results.
  const foldTarget = (rows: MergedSearchResult[] = []): MergedSearchResult | undefined => {
    const [top, runnerUp] = rows
      .map((row) => ({ row, votes: tagVotes.get(row) ?? 0 }))
      .sort((a, b) => b.votes - a.votes)
    if (!top) return undefined
    const rival = rivalVotes.get(top.row)
    if (!runnerUp && rival === undefined) return top.row
    const runnerUpVotes = Math.max(runnerUp?.votes ?? 0, rival ?? 0)
    return top.votes >= FOLD_MIN_VOTES && top.votes >= runnerUpVotes * FOLD_VOTE_RATIO
      ? top.row
      : undefined
  }
  for (const [key, row] of [...byKey]) {
    if (row.mbid) continue
    const target = foldTarget(mbidRowsByName.get(searchNameKey(row.name)))
    if (!target) continue
    mergeInto(target, row)
    byKey.delete(key)
  }

  const merged = Array.from(byKey.values())
  // A name-only row left beside same-name MBID rows cannot be told apart, so it ranks below them.
  const unmatchedSameName = (row: MergedSearchResult) =>
    !row.mbid && mbidRowsByName.has(searchNameKey(row.name))

  merged.sort((a, b) => {
    const relevanceDiff = computeNameRelevance(query, b.name) - computeNameRelevance(query, a.name)
    if (relevanceDiff !== 0) return relevanceDiff

    const unmatchedDiff = Number(unmatchedSameName(a)) - Number(unmatchedSameName(b))
    if (unmatchedDiff !== 0) return unmatchedDiff

    const sourceDiff = b.sources.length - a.sources.length
    if (sourceDiff !== 0) return sourceDiff

    const popularityDiff = popularityTieBreaker(b) - popularityTieBreaker(a)
    if (popularityDiff !== 0) return popularityDiff

    return a.name.length - b.name.length
  })

  return merged.slice(0, limit)
}
