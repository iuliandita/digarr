import PQueue from 'p-queue'
import type { MBReleaseGroup } from './musicbrainz'
import {
  MUSICBRAINZ_CACHE_TTL_MS,
  MUSICBRAINZ_NOT_FOUND_TTL_MS,
  RELEASE_GROUP_FRESH_MS,
} from './musicbrainz-cache'

type Catalog = { groups: MBReleaseGroup[]; cacheable: boolean }
type CatalogTimestamps = { fetchedAt: number; expiresAt: number }
type Refresh = { refreshStale: boolean }
export const CATALOG_REFRESH_PRIORITY = { background: 0, coverage: 1 }
type RefreshLane = keyof typeof CATALOG_REFRESH_PRIORITY
const UNCACHEABLE_RETRY_MS = 60_000

export type CatalogRequestPriority = { value: number; onChange?: (value: number) => void }
type PendingCatalog = {
  promise: Promise<MBReleaseGroup[]>
  controller: AbortController
  waiters: Map<number, number>
  priority: CatalogRequestPriority
}

export function createReleaseGroupCache({
  now = Date.now,
  maxEntries = 2000,
}: {
  now?: () => number
  maxEntries?: number
} = {}) {
  const entries = new Map<string, { groups: MBReleaseGroup[] | null } & CatalogTimestamps>()
  const retryAfter = new Map<string, number>()
  const inFlight = new Map<string, PendingCatalog>()
  const lanes = {
    background: {
      queue: new PQueue({ concurrency: 3 }),
      artists: new Map<string, Refresh>(),
      max: 100,
    },
    coverage: {
      queue: new PQueue({ concurrency: 3 }),
      artists: new Map<string, Refresh>(),
      max: 50,
    },
  }

  function remember<T>(map: Map<string, T>, artistMbid: string, value: T) {
    if (maxEntries <= 0) return
    map.delete(artistMbid)
    map.set(artistMbid, value)
    if (map.size > maxEntries) {
      const oldest = map.keys().next()
      if (!oldest.done) map.delete(oldest.value)
    }
  }

  function updatePriority(artistMbid: string, pending: PendingCatalog) {
    const floor = lanes.coverage.artists.has(artistMbid) ? CATALOG_REFRESH_PRIORITY.coverage : 0
    const next = Math.max(floor, ...pending.waiters.keys())
    if (pending.priority.value === next) return
    pending.priority.value = next
    pending.priority.onChange?.(next)
  }

  function store(
    artistMbid: string,
    groups: MBReleaseGroup[] | null,
    timestamps?: CatalogTimestamps,
  ) {
    const fetchedAt = timestamps?.fetchedAt ?? now()
    const ttl =
      groups === null ? MUSICBRAINZ_NOT_FOUND_TTL_MS : MUSICBRAINZ_CACHE_TTL_MS['release-groups']
    if (timestamps === undefined) retryAfter.delete(artistMbid)
    remember(entries, artistMbid, {
      groups: structuredClone(groups),
      fetchedAt,
      expiresAt: timestamps?.expiresAt ?? fetchedAt + ttl,
    })
  }

  function refreshDeferred(artistMbid: string): boolean {
    const until = retryAfter.get(artistMbid)
    if (until === undefined) return false
    if (until > now()) return true
    retryAfter.delete(artistMbid)
    return false
  }

  return {
    set: store,
    refreshDeferred,

    isFresh(fetchedAt: number): boolean {
      return now() - fetchedAt < RELEASE_GROUP_FRESH_MS
    },

    peek(artistMbid: string) {
      const entry = entries.get(artistMbid)
      if (!entry) return null
      entries.delete(artistMbid)
      if (entry.expiresAt <= now()) return null
      entries.set(artistMbid, entry)
      return { fetchedAt: entry.fetchedAt, groups: structuredClone(entry.groups) }
    },

    enqueue(
      artistMbid: string,
      lane: RefreshLane,
      refreshStale: boolean,
      run: (request: Readonly<Refresh>) => Promise<void>,
    ): void {
      if (refreshDeferred(artistMbid)) return
      const { queue, artists, max } = lanes[lane]
      const pending = lanes.coverage.artists.get(artistMbid) ?? artists.get(artistMbid)
      if (pending) {
        pending.refreshStale ||= refreshStale
        return
      }
      if (artists.size >= max) return
      const request = { refreshStale }
      artists.set(artistMbid, request)
      const loading = inFlight.get(artistMbid)
      if (loading) updatePriority(artistMbid, loading)
      void queue.add(async () => {
        try {
          await run(request)
        } finally {
          artists.delete(artistMbid)
          const shared = inFlight.get(artistMbid)
          if (shared) updatePriority(artistMbid, shared)
        }
      })
    },

    async fetch(
      artistMbid: string,
      priority: number,
      load: (signal: AbortSignal, priority: CatalogRequestPriority) => Promise<Catalog>,
      signal?: AbortSignal,
    ): Promise<MBReleaseGroup[]> {
      signal?.throwIfAborted()
      let pending = inFlight.get(artistMbid)
      if (!pending) {
        const controller = new AbortController()
        const requestPriority = { value: priority }
        const shared: PendingCatalog = {
          controller,
          priority: requestPriority,
          waiters: new Map(),
          promise: Promise.resolve()
            .then(() => load(controller.signal, requestPriority))
            .then(({ groups, cacheable }) => {
              controller.signal.throwIfAborted()
              if (cacheable) store(artistMbid, groups)
              else remember(retryAfter, artistMbid, now() + UNCACHEABLE_RETRY_MS)
              return groups
            })
            .finally(() => {
              if (inFlight.get(artistMbid)?.controller === controller) inFlight.delete(artistMbid)
            }),
        }
        pending = shared
        inFlight.set(artistMbid, pending)
      }
      pending.waiters.set(priority, (pending.waiters.get(priority) ?? 0) + 1)
      updatePriority(artistMbid, pending)
      let onAbort: (() => void) | undefined
      try {
        const groups = await new Promise<MBReleaseGroup[]>((resolve, reject) => {
          onAbort = () => reject(signal?.reason)
          signal?.addEventListener('abort', onAbort, { once: true })
          pending.promise.then(resolve, reject)
          if (signal?.aborted) onAbort()
        })
        return structuredClone(groups)
      } finally {
        if (onAbort) signal?.removeEventListener('abort', onAbort)
        const remaining = (pending.waiters.get(priority) ?? 1) - 1
        if (remaining > 0) pending.waiters.set(priority, remaining)
        else pending.waiters.delete(priority)
        // A disconnect must not cancel another caller's shared catalog lookup.
        if (pending.waiters.size === 0) {
          if (inFlight.get(artistMbid) === pending) inFlight.delete(artistMbid)
          pending.controller.abort()
        } else {
          updatePriority(artistMbid, pending)
        }
      }
    },
  }
}

export type ReleaseGroupCache = ReturnType<typeof createReleaseGroupCache>

export const releaseGroupCache = createReleaseGroupCache()
