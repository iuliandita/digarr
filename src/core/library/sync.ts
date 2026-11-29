import PQueue from 'p-queue'
import type { createMusicBrainzClient } from '@/core/clients/musicbrainz'
import { recordFailureSafely } from '@/core/jobs/record-failure-safely'
import type { JobRecorder, JobType } from '@/core/jobs/types'
import { conciseErrMsg } from '@/core/validation'
import { type ReconciledAlbum, reconcileAlbumsForArtist } from './album-reconciler'
import { type ReconciledArtist, type ReconcilerContext, reconcileArtist } from './reconciler'
import type { LibrarySource } from './sources/types'
import { emptyLibrarySyncCounts, type LibrarySyncStateRow, type LibrarySyncStore } from './store'

const LIBRARY_SYNC_JOB_TYPE: JobType = 'library_sync'
const FRESH_FRACTION = 0.9

/** Sentinel substring used by callers to detect "source not configured" failures
 *  and trigger fallback retry logic. Keep in sync with syncSpecificSource error msg. */
export const SOURCE_NOT_CONFIGURED_ERROR = 'not configured'

type MBClient = Pick<
  ReturnType<typeof createMusicBrainzClient>,
  'searchArtist' | 'getReleaseGroups' | 'searchReleaseGroups'
>

export type SourceSyncResult =
  | {
      source: string
      status: 'completed'
      counts: ReconcilerContext['counts']
    }
  | {
      source: string
      status: 'skipped_fresh'
      counts: ReconcilerContext['counts'] | null
    }
  | {
      source: string
      status: 'failed'
      error: string
    }

export type SyncSummary = {
  userId: number | null
  results: SourceSyncResult[]
}

export type SyncOptions = {
  force?: boolean
  onProgress?: (msg: string) => void
  t?: import('@/core/i18n/translator').Translator
}

export type SyncOrchestratorDeps = {
  store: LibrarySyncStore
  recorder: JobRecorder
  mbClient: MBClient
  buildPerUserSources: (userId: number) => Promise<LibrarySource[]>
  buildGlobalSources: () => Promise<LibrarySource[]>
  /** Stale threshold in hours; matches settings.librarySyncIntervalHours */
  staleHours: number
}

function deduplicateAlbums(
  albums: ReconciledAlbum[],
  artists: Array<{ sourceArtistId: string; mbid: string }>,
): ReconciledAlbum[] {
  const artistMbids = new Map(artists.map((artist) => [artist.sourceArtistId, artist.mbid]))
  const bySourceAlbumId = new Map<string, ReconciledAlbum>()

  for (const album of albums) {
    const existing = bySourceAlbumId.get(album.sourceAlbumId)
    if (!existing) {
      bySourceAlbumId.set(album.sourceAlbumId, album)
      continue
    }

    const albumMatchesSourceArtist = artistMbids.get(album.sourceArtistId) === album.artistMbid
    const existingMatchesSourceArtist =
      artistMbids.get(existing.sourceArtistId) === existing.artistMbid
    if (
      (albumMatchesSourceArtist && !existingMatchesSourceArtist) ||
      (albumMatchesSourceArtist === existingMatchesSourceArtist &&
        album.artistMbid.localeCompare(existing.artistMbid) < 0)
    ) {
      bySourceAlbumId.set(album.sourceAlbumId, album)
    }
  }

  return [...bySourceAlbumId.values()].sort((a, b) =>
    a.sourceAlbumId.localeCompare(b.sourceAlbumId),
  )
}

export function createSyncOrchestrator(deps: SyncOrchestratorDeps) {
  const inFlight = new Map<string, Promise<SourceSyncResult>>()

  function lastSuccessfulAttempt(state: LibrarySyncStateRow | null): Date | null {
    if (state?.lastSyncStatus !== 'completed' || !state.lastSyncCompletedAt) return null
    if (state.lastSyncStartedAt && state.lastSyncStartedAt > state.lastSyncCompletedAt) return null
    return state.lastSyncCompletedAt
  }

  function isFresh(state: LibrarySyncStateRow): boolean {
    const completedAt = lastSuccessfulAttempt(state)
    if (!completedAt) return false
    const since = state.lastSyncStartedAt ?? completedAt
    // The scheduler ticks once per staleHours; a full-period threshold would skip every
    // other tick whenever a sync started a little after its tick.
    return Date.now() - since.getTime() < deps.staleHours * 60 * 60 * 1000 * FRESH_FRACTION
  }

  async function syncSource(
    source: LibrarySource,
    userId: number | null,
    options?: SyncOptions,
  ): Promise<SourceSyncResult> {
    const key = `${userId ?? 'global'}:${source.id}`
    const existing = inFlight.get(key)
    if (existing) return existing

    const promise = doSync(source, userId, options).finally(() => {
      inFlight.delete(key)
    })
    inFlight.set(key, promise)
    return promise
  }

  async function doSync(
    source: LibrarySource,
    userId: number | null,
    options?: SyncOptions,
  ): Promise<SourceSyncResult> {
    if (!options?.force) {
      const state = await deps.store.getLibrarySyncState(userId, source.id)
      if (state && isFresh(state)) {
        return { source: source.id, status: 'skipped_fresh', counts: state.lastSyncCounts }
      }
    }

    let jobId: number | null = null
    try {
      jobId = await deps.recorder.start({
        type: LIBRARY_SYNC_JOB_TYPE,
        userId: userId ?? undefined,
        metadata: { source: source.id },
      })

      await deps.store.upsertLibrarySyncState(userId, source.id, {
        lastSyncStartedAt: new Date(),
        lastSyncStatus: 'running',
        lastSyncError: null,
      })

      options?.onProgress?.(
        options?.t
          ? options.t('librarySync.message.syncingSource', source.name)
          : `Syncing ${source.name}...`,
      )
      const rawArtists = await source.listArtists()

      const overrides = userId != null ? await deps.store.getAllOverrides(userId) : new Map()
      const knownMbids =
        userId != null ? await deps.store.getKnownMbidsForUser(userId) : new Set<string>()
      const previousMatches = await deps.store.listArtistMatches(userId, source.id)
      const counts = emptyLibrarySyncCounts()
      const mbClient: MBClient = options?.force
        ? {
            searchReleaseGroups: (title, names) =>
              deps.mbClient.searchReleaseGroups(title, names, { bypassCache: true }),
            searchArtist: (query) => deps.mbClient.searchArtist(query, { bypassCache: true }),
            getReleaseGroups: (mbid, types) =>
              deps.mbClient.getReleaseGroups(mbid, types, { bypassCache: true }),
          }
        : deps.mbClient
      const ctx: ReconcilerContext = {
        userId,
        overrides,
        knownMbids,
        previousMatches,
        mbClient,
        cacheLookup: (nameNormalized) =>
          userId != null
            ? deps.store.findReconciledByNormalizedName(userId, nameNormalized)
            : Promise.resolve([]),
        counts,
      }

      const reconciled: ReconciledArtist[] = []
      for (const artist of rawArtists) {
        reconciled.push(await reconcileArtist(artist, source.id, ctx))
      }

      let writtenCounts: ReturnType<typeof emptyLibrarySyncCounts>
      const listAlbums = source.listAlbums
      if (source.capabilities.includes('listAlbums') && listAlbums) {
        const albumQueue = new PQueue({ concurrency: 3 })
        const matchedArtists = reconciled.filter(
          (artist): artist is (typeof reconciled)[number] & { mbid: string } =>
            artist.mbid !== null,
        )
        const albumRows: ReconciledAlbum[] = []
        const albumTasks: Promise<void>[] = []

        for (const artist of matchedArtists) {
          albumTasks.push(
            albumQueue.add(async () => {
              const rawAlbums = await listAlbums(artist.sourceArtistId)
              const reconciledAlbums = await reconcileAlbumsForArtist(artist.mbid, rawAlbums, {
                mbClient,
                onMbError: () => {
                  counts.mbApiCallsFailed = (counts.mbApiCallsFailed ?? 0) + 1
                },
              })
              albumRows.push(...reconciledAlbums)
            }),
          )
        }

        const albumResults = await Promise.allSettled(albumTasks)
        await albumQueue.onIdle()
        const rejectedTask = albumResults.find((result) => result.status === 'rejected')
        if (rejectedTask?.status === 'rejected') throw rejectedTask.reason

        const uniqueAlbumRows = deduplicateAlbums(albumRows, matchedArtists)

        writtenCounts = await deps.store.replaceLibrarySnapshot(
          userId,
          source.id,
          reconciled,
          uniqueAlbumRows,
        )
      } else {
        writtenCounts = await deps.store.replaceLibraryArtists(userId, source.id, reconciled)
      }
      // Merge writer counts (tally pass) with reconciler counts (cacheHits, mbApiCalls)
      const merged = {
        ...writtenCounts,
        cacheHits: counts.cacheHits,
        mbApiCalls: counts.mbApiCalls,
        mbApiCallsFailed: counts.mbApiCallsFailed ?? 0,
        albumsSynced: writtenCounts.albumsSynced ?? 0,
      }

      await deps.store.upsertLibrarySyncState(userId, source.id, {
        lastSyncCompletedAt: new Date(),
        lastSyncStatus: 'completed',
        lastSyncError: null,
        lastSyncCounts: merged,
      })
      await deps.recorder.complete(jobId, { metadata: { counts: merged } })
      return { source: source.id, status: 'completed', counts: merged }
    } catch (err: unknown) {
      const error = conciseErrMsg(err)
      // The state-update itself can fail if the DB is the source of the original error.
      // Swallow secondary failures so they don't escape doSync.
      try {
        await deps.store.upsertLibrarySyncState(userId, source.id, {
          lastSyncStatus: 'failed',
          lastSyncError: error,
        })
      } catch {
        // best-effort
      }
      if (jobId !== null) {
        await recordFailureSafely(deps.recorder, jobId, error)
      }
      return { source: source.id, status: 'failed', error }
    }
  }

  async function runSourcesIsolated(
    sources: LibrarySource[],
    userId: number | null,
    options?: SyncOptions,
  ): Promise<SourceSyncResult[]> {
    const ordered = [...sources].sort((a, b) => {
      if (a.mbidQuality === b.mbidQuality) return 0
      return a.mbidQuality === 'high' ? -1 : 1
    })
    const results: SourceSyncResult[] = []
    for (const src of ordered) {
      results.push(await syncSource(src, userId, options))
    }
    return results
  }

  return {
    async hasDueGlobalSync(intervalHours: number): Promise<boolean> {
      const sources = await deps.buildGlobalSources()
      const cutoff = Date.now() - intervalHours * 60 * 60 * 1000
      const states = await Promise.all(
        sources.map((source) => deps.store.getLibrarySyncState(null, source.id)),
      )
      return states.some((state) => {
        const completedAt = lastSuccessfulAttempt(state)
        return !completedAt || completedAt.getTime() <= cutoff
      })
    },

    isRunning(userId: number | null, sourceId: string): boolean {
      return inFlight.has(`${userId ?? 'global'}:${sourceId}`)
    },

    /** Which scope (per-user first, then global) has `sourceId` configured, or null. */
    async resolveSourceScope(
      userId: number,
      sourceId: string,
    ): Promise<{ userId: number | null } | null> {
      if ((await deps.buildPerUserSources(userId)).some((s) => s.id === sourceId)) {
        return { userId }
      }
      if ((await deps.buildGlobalSources()).some((s) => s.id === sourceId)) {
        return { userId: null }
      }
      return null
    },

    async syncGlobal(options?: SyncOptions): Promise<SyncSummary> {
      const sources = await deps.buildGlobalSources()
      const results = await runSourcesIsolated(sources, null, options)
      return { userId: null, results }
    },

    async syncForUser(userId: number, options?: SyncOptions): Promise<SyncSummary> {
      const sources = await deps.buildPerUserSources(userId)
      const results = await runSourcesIsolated(sources, userId, options)
      return { userId, results }
    },

    async syncSpecificSource(
      userId: number | null,
      sourceId: string,
      options?: SyncOptions,
    ): Promise<SourceSyncResult> {
      const sources =
        userId === null ? await deps.buildGlobalSources() : await deps.buildPerUserSources(userId)
      const src = sources.find((s) => s.id === sourceId)
      if (!src) {
        return {
          source: sourceId,
          status: 'failed',
          error: `Source '${sourceId}' ${SOURCE_NOT_CONFIGURED_ERROR}`,
        }
      }
      return syncSource(src, userId, options)
    },
  }
}

export type SyncOrchestrator = ReturnType<typeof createSyncOrchestrator>
