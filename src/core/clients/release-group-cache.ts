import PQueue from 'p-queue'
import type { MBReleaseGroup } from './musicbrainz'
import { MUSICBRAINZ_CACHE_TTL_MS, RELEASE_GROUP_FRESH_MS } from './musicbrainz-cache'

type Catalog = { groups: MBReleaseGroup[]; cacheable: boolean }
type CatalogTimestamps = { fetchedAt: number; expiresAt: number }
const MAX_BACKGROUND_ARTISTS = 100

export function createReleaseGroupCache({
  now = Date.now,
  maxEntries = 2000,
}: {
  now?: () => number
  maxEntries?: number
} = {}) {
  const entries = new Map<string, { groups: MBReleaseGroup[] } & CatalogTimestamps>()
  const inFlight = new Map<
    string,
    { promise: Promise<MBReleaseGroup[]>; controller: AbortController; waiters: number }
  >()
  const background = new PQueue({ concurrency: 3 })
  const backgroundArtists = new Map<string, { refreshStale: boolean }>()

  function store(artistMbid: string, groups: MBReleaseGroup[], timestamps?: CatalogTimestamps) {
    if (maxEntries <= 0) return
    const fetchedAt = timestamps?.fetchedAt ?? now()
    entries.delete(artistMbid)
    entries.set(artistMbid, {
      groups: structuredClone(groups),
      fetchedAt,
      expiresAt: timestamps?.expiresAt ?? fetchedAt + MUSICBRAINZ_CACHE_TTL_MS['release-groups'],
    })
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value
      if (oldest !== undefined) entries.delete(oldest)
    }
  }

  return {
    set: store,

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
      refreshStale: boolean,
      run: (request: Readonly<{ refreshStale: boolean }>) => Promise<void>,
    ): void {
      const pending = backgroundArtists.get(artistMbid)
      if (pending) {
        pending.refreshStale ||= refreshStale
        return
      }
      if (backgroundArtists.size >= MAX_BACKGROUND_ARTISTS) return
      const request = { refreshStale }
      backgroundArtists.set(artistMbid, request)
      void background.add(async () => {
        try {
          await run(request)
        } finally {
          backgroundArtists.delete(artistMbid)
        }
      })
    },

    async fetch(
      artistMbid: string,
      load: (signal: AbortSignal) => Promise<Catalog>,
      signal?: AbortSignal,
    ): Promise<MBReleaseGroup[]> {
      signal?.throwIfAborted()
      let pending = inFlight.get(artistMbid)
      if (!pending) {
        const controller = new AbortController()
        const shared = {
          controller,
          waiters: 0,
          promise: Promise.resolve()
            .then(() => load(controller.signal))
            .then(({ groups, cacheable }) => {
              controller.signal.throwIfAborted()
              if (cacheable) store(artistMbid, groups)
              return groups
            })
            .finally(() => {
              if (inFlight.get(artistMbid)?.controller === controller) inFlight.delete(artistMbid)
            }),
        }
        pending = shared
        inFlight.set(artistMbid, pending)
      }
      pending.waiters += 1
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
        pending.waiters -= 1
        // A disconnect must not cancel another caller's shared catalog lookup.
        if (pending.waiters === 0) {
          if (inFlight.get(artistMbid) === pending) inFlight.delete(artistMbid)
          pending.controller.abort()
        }
      }
    },
  }
}

export type ReleaseGroupCache = ReturnType<typeof createReleaseGroupCache>

export const releaseGroupCache = createReleaseGroupCache()
