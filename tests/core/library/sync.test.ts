// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMusicBrainzClient } from '@/core/clients/musicbrainz'
import { createReleaseGroupCache } from '@/core/clients/release-group-cache'
import { scheduleBootLibraryMaintenance } from '@/core/library/scheduler'
import { createSubsonicLibrarySource } from '@/core/library/sources/subsonic'
import type { LibraryAlbum, LibrarySource } from '@/core/library/sources/types'
import type { LibrarySyncStore } from '@/core/library/store'
import { createSyncOrchestrator } from '@/core/library/sync'

// Microtask yield: introduces an async boundary without burning wall time.
// Used inside mocks that simulated slow I/O via setTimeout. Coalescing and
// p-queue ordering tests care about the async gap, not the specific delay.
const asyncYield = () => new Promise<void>((r) => setImmediate(r))

function makeStore(): LibrarySyncStore {
  return {
    replaceLibrarySnapshot: vi.fn(async () => ({
      total: 0,
      matchedMbid: 0,
      matchedNameExact: 0,
      matchedNameAnchored: 0,
      matchedDisambiguated: 0,
      unreconciledAmbiguous: 0,
      unreconciledNoCandidate: 0,
      cacheHits: 0,
      mbApiCalls: 0,
      albumsSynced: 0,
    })),
    replaceLibraryArtists: vi.fn(async () => ({
      total: 0,
      matchedMbid: 0,
      matchedNameExact: 0,
      matchedNameAnchored: 0,
      matchedDisambiguated: 0,
      unreconciledAmbiguous: 0,
      unreconciledNoCandidate: 0,
      cacheHits: 0,
      mbApiCalls: 0,
    })),
    listArtistMatches: vi.fn(async () => new Map()),
    findReconciledByNormalizedName: vi.fn(async () => []),
    getLibrarySyncState: vi.fn(async () => null),
    upsertLibrarySyncState: vi.fn(async () => {}),
    clearRunningSyncStates: vi.fn(async () => 0),
    getOverride: vi.fn(async () => null),
    getAllOverrides: vi.fn(async () => new Map()),
    upsertOverride: vi.fn(async () => {}),
    deleteOverride: vi.fn(async () => {}),
    bulkIgnoreArtists: vi.fn(async () => {}),
    upsertAlbumOverride: vi.fn(async () => {}),
    deleteAlbumOverride: vi.fn(async () => {}),
    bulkIgnoreAlbums: vi.fn(async () => {}),
    listAlbumOverrides: vi.fn(async () => []),
    getKnownMbidsForUser: vi.fn(async () => new Set<string>()),
    userHasAnySyncState: vi.fn(async () => false),
    userHasOwnSyncState: vi.fn(async () => false),
    listSyncStateForUser: vi.fn(async () => []),
    listUnreconciledForUser: vi.fn(async () => ({ items: [], total: 0 })),
    listUnreconciledAlbumsForUser: vi.fn(async () => ({ items: [], total: 0 })),
    listOwnedAlbumsForArtist: vi.fn(async () => []),
  }
}

function makeJobRecorder() {
  return {
    start: vi.fn(async () => 1),
    complete: vi.fn(async () => {}),
    fail: vi.fn(async () => {}),
    cancel: vi.fn().mockResolvedValue(undefined),
    markStuck: vi.fn(async () => 0),
  }
}

const mbClient = {
  searchArtist: vi.fn(async () => ({ artists: [] })),
  searchReleaseGroups: vi.fn().mockResolvedValue({ 'release-groups': [] }),
  getReleaseGroups: vi.fn(async () => []),
}

function source(id: string, mbidQuality: 'high' | 'low' = 'high'): LibrarySource {
  return {
    id,
    name: id,
    capabilities: ['listArtists'],
    userId: null,
    mbidQuality,
    listArtists: vi.fn(async () => []),
    testConnection: async () => ({ success: true, message: 'ok' }),
  }
}

function sourceWithAlbums(
  id: string,
  artists: Array<{ sourceArtistId: string; name: string; mbid?: string | null }>,
  albumsByArtist: Record<string, LibraryAlbum[]>,
): LibrarySource {
  return {
    id,
    name: id,
    capabilities: ['listArtists', 'listAlbums'],
    userId: null,
    mbidQuality: 'high',
    listArtists: vi.fn(
      async () => artists as unknown as Awaited<ReturnType<LibrarySource['listArtists']>>,
    ),
    listAlbums: vi.fn(async (sourceArtistId: string) => albumsByArtist[sourceArtistId] ?? []),
    testConnection: async () => ({ success: true, message: 'ok' }),
  }
}

let store: ReturnType<typeof makeStore>
let recorder: ReturnType<typeof makeJobRecorder>

beforeEach(() => {
  store = makeStore()
  recorder = makeJobRecorder()
  vi.useRealTimers()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createSyncOrchestrator', () => {
  it('runs sources in mbidQuality order (high first)', async () => {
    const order: string[] = []
    const lidarr = source('lidarr', 'high')
    const plex = source('plex', 'low')
    lidarr.listArtists = vi.fn(async () => {
      order.push('lidarr')
      return []
    })
    plex.listArtists = vi.fn(async () => {
      order.push('plex')
      return []
    })

    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [plex],
      buildGlobalSources: async () => [lidarr],
      staleHours: 6,
    })
    await sync.syncForUser(1)

    // syncForUser only walks per-user sources - global sources are syncGlobal's job
    // but Task 12 has the orchestrator order both within a single call when called from
    // the scheduler. Update test expectations once we wire the scheduler.
    expect(order).toEqual(['plex'])
  })

  it('per-source failure does not stop other sources', async () => {
    const a = source('a')
    const b = source('b')
    a.listArtists = vi.fn(async () => {
      throw new Error('boom')
    })
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a, b],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    const summary = await sync.syncForUser(1)
    expect(summary.results.find((r) => r.source === 'a')?.status).toBe('failed')
    expect(summary.results.find((r) => r.source === 'b')?.status).toBe('completed')
  })

  it('skips sources with fresh sync state unless force=true', async () => {
    const a = source('a')
    a.listArtists = vi.fn(async () => [{ sourceArtistId: '1', name: 'Nobody Known' }])
    store.getLibrarySyncState = vi.fn(async () => ({
      userId: 1,
      source: 'a',
      lastSyncStartedAt: new Date(),
      lastSyncCompletedAt: new Date(), // brand new = fresh
      lastSyncStatus: 'completed',
      lastSyncError: null,
      lastSyncCounts: null,
    }))
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    const summary = await sync.syncForUser(1)
    expect(summary.results[0]?.status).toBe('skipped_fresh')
    expect(a.listArtists).not.toHaveBeenCalled()

    const forced = await sync.syncForUser(1, { force: true })
    expect(forced.results[0]?.status).toBe('completed')
    expect(a.listArtists).toHaveBeenCalled()
    // A forced sync must not answer artist searches from the MusicBrainz cache.
    expect(mbClient.searchArtist).toHaveBeenCalledWith('nobody known', { bypassCache: true })
  })

  it.each([
    ['a sync started just under one period ago', 5.5, 'completed'],
    ['a failed last sync', 0, 'failed'],
  ])('syncs again after %s', async (_label, startedHoursAgo, lastSyncStatus) => {
    const a = source('a')
    a.listArtists = vi.fn(async () => [])
    store.getLibrarySyncState = vi.fn(async () => ({
      userId: 1,
      source: 'a',
      lastSyncStartedAt: new Date(Date.now() - startedHoursAgo * 3_600_000),
      lastSyncCompletedAt: new Date(),
      lastSyncStatus,
      lastSyncError: null,
      lastSyncCounts: null,
    }))
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    expect((await sync.syncForUser(1)).results[0]?.status).toBe('completed')
  })

  it.each<{
    syncAgeHours: number | null
    scanAgeHours: number | null
    syncAttempt?: 'failed' | 'running' | 'newer start'
    scanAttempt?: 'failed' | 'interrupted' | 'partial'
    runsSync: boolean
    runsScan: boolean
  }>([
    { syncAgeHours: 5.5, scanAgeHours: 5.5, runsSync: false, runsScan: false },
    { syncAgeHours: 6, scanAgeHours: 5.5, runsSync: true, runsScan: false },
    { syncAgeHours: 5.5, scanAgeHours: 6, runsSync: false, runsScan: true },
    { syncAgeHours: null, scanAgeHours: null, runsSync: true, runsScan: true },
    { syncAgeHours: 1, scanAgeHours: 1, syncAttempt: 'failed', runsSync: true, runsScan: false },
    { syncAgeHours: 1, scanAgeHours: 1, syncAttempt: 'running', runsSync: true, runsScan: false },
    {
      syncAgeHours: 1,
      scanAgeHours: 1,
      syncAttempt: 'newer start',
      runsSync: true,
      runsScan: false,
    },
    { syncAgeHours: 1, scanAgeHours: 1, scanAttempt: 'failed', runsSync: false, runsScan: true },
    {
      syncAgeHours: 1,
      scanAgeHours: 1,
      scanAttempt: 'interrupted',
      runsSync: false,
      runsScan: true,
    },
    { syncAgeHours: 1, scanAgeHours: 1, scanAttempt: 'partial', runsSync: false, runsScan: false },
  ])(
    'runs only due maintenance at boot (case %#)',
    async ({ syncAgeHours, scanAgeHours, syncAttempt, scanAttempt, runsSync, runsScan }) => {
      vi.useFakeTimers()
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.5)
      try {
        const bootDelay = 210_000
        const atBootRun = Date.now() + bootDelay
        const lidarr = source('lidarr')
        store.getLibrarySyncState = vi.fn(async () =>
          syncAgeHours === null
            ? null
            : {
                userId: null,
                source: 'lidarr',
                lastSyncStartedAt:
                  syncAttempt === 'failed'
                    ? null
                    : new Date(atBootRun - (syncAgeHours + (syncAttempt ? -0.5 : 1)) * 3_600_000),
                lastSyncCompletedAt: new Date(atBootRun - syncAgeHours * 3_600_000),
                lastSyncStatus:
                  !syncAttempt || syncAttempt === 'newer start' ? 'completed' : syncAttempt,
                lastSyncError: null,
                lastSyncCounts: null,
              },
        )
        const sync = createSyncOrchestrator({
          store,
          recorder,
          mbClient,
          buildPerUserSources: async () => [],
          buildGlobalSources: async () => [lidarr],
          staleHours: 6,
        })
        const syncGlobal = vi.spyOn(sync, 'syncGlobal')
        const startScan = vi.fn()
        scheduleBootLibraryMaintenance({
          intervalHours: 6,
          orchestrator: sync,
          isHealthConfigured: async () => true,
          libraryHealth: {
            getState: async () =>
              scanAgeHours === null
                ? null
                : {
                    lastStartedAt: new Date(
                      atBootRun -
                        (scanAgeHours +
                          (scanAttempt === 'failed' || scanAttempt === 'interrupted' ? -0.5 : 1)) *
                          3_600_000,
                    ),
                    lastCompletedAt: new Date(atBootRun - scanAgeHours * 3_600_000),
                    lastError:
                      scanAttempt === 'failed' || scanAttempt === 'partial' ? scanAttempt : null,
                    checks: [],
                  },
            startScan,
          },
        })
        await vi.advanceTimersByTimeAsync(bootDelay - 1)
        expect(syncGlobal).not.toHaveBeenCalled()
        expect(startScan).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(syncGlobal).toHaveBeenCalledTimes(Number(runsSync))
        expect(lidarr.listArtists).toHaveBeenCalledTimes(Number(runsSync))
        expect(startScan).toHaveBeenCalledTimes(Number(runsScan))
      } finally {
        vi.useRealTimers()
        random.mockRestore()
      }
    },
  )

  it('coalesces parallel calls to the same (user, source)', async () => {
    const a = source('a')
    let listCalls = 0
    a.listArtists = vi.fn(async () => {
      listCalls += 1
      await asyncYield()
      return []
    })
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    const [r1, r2] = await Promise.all([sync.syncForUser(1), sync.syncForUser(1)])
    expect(listCalls).toBe(1) // coalesced
    expect(r1.results[0]?.status).toBe('completed')
    expect(r2.results[0]?.status).toBe('completed')
  })

  it('records job_runs via recorder.start/complete on success', async () => {
    const a = source('a')
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    await sync.syncForUser(1)
    expect(recorder.start).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'library_sync', userId: 1 }),
    )
    expect(recorder.complete).toHaveBeenCalledWith(1, expect.anything())
  })

  it('records job failure via recorder.fail on source error', async () => {
    const a = source('a')
    a.listArtists = vi.fn(async () => {
      throw new Error('boom')
    })
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    await sync.syncForUser(1)
    expect(recorder.fail).toHaveBeenCalled()
  })

  it('syncs albums for matched artists and stores albumsSynced in counts', async () => {
    store.replaceLibrarySnapshot = vi.fn(async () => ({
      total: 1,
      matchedMbid: 1,
      matchedNameExact: 0,
      matchedNameAnchored: 0,
      matchedDisambiguated: 0,
      unreconciledAmbiguous: 0,
      unreconciledNoCandidate: 0,
      cacheHits: 0,
      mbApiCalls: 0,
      albumsSynced: 1,
    }))
    const a = sourceWithAlbums(
      'lidarr',
      [{ sourceArtistId: '1', name: 'Radiohead', mbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711' }],
      {
        '1': [{ sourceAlbumId: 'alb-1', sourceArtistId: '1', title: 'OK Computer' }],
      },
    )

    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient: {
        ...mbClient,
        getReleaseGroups: vi.fn(async () => [
          {
            id: '11111111-1111-1111-1111-111111111111',
            title: 'OK Computer',
            type: 'Album',
            firstReleaseDate: '1997-06-16',
          },
        ]),
      },
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })

    const summary = await sync.syncForUser(1, { force: true })

    expect(store.replaceLibrarySnapshot).toHaveBeenCalled()
    expect(summary.results[0]).toMatchObject({
      status: 'completed',
      counts: expect.objectContaining({ albumsSynced: 1 }),
    })
  })

  it('deduplicates shared albums and keeps the row matching the source album artist', async () => {
    const primaryMbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
    const collaboratorMbid = '8f6bd1e4-fbe1-4f50-aa9b-94c450ec0a11'
    const a = sourceWithAlbums(
      'subsonic',
      [
        { sourceArtistId: 'primary', name: 'Primary Artist', mbid: primaryMbid },
        { sourceArtistId: 'collaborator', name: 'Collaborator', mbid: collaboratorMbid },
      ],
      {
        primary: [
          {
            sourceAlbumId: 'shared-album',
            sourceArtistId: 'primary',
            title: 'Shared Album',
          },
        ],
        collaborator: [
          {
            sourceAlbumId: 'shared-album',
            sourceArtistId: 'primary',
            title: 'Shared Album',
          },
        ],
      },
    )
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })

    const summary = await sync.syncForUser(1, { force: true })

    expect(summary.results[0]?.status).toBe('completed')
    const albums = vi.mocked(store.replaceLibrarySnapshot).mock.calls[0]?.[3]
    expect(albums).toEqual([
      expect.objectContaining({
        sourceAlbumId: 'shared-album',
        sourceArtistId: 'primary',
        artistMbid: primaryMbid,
      }),
    ])
  })

  it('reports a bounded nested database cause instead of the generated query', async () => {
    const cause = Object.assign(
      new Error(
        `duplicate key value violates unique constraint "library_albums_natural_key_idx" at postgres://user:s3cret@db/library ${'x'.repeat(400)}`,
      ),
      { code: '23505' },
    )
    store.replaceLibrarySnapshot = vi.fn().mockRejectedValue(
      Object.assign(new Error(`Failed query: insert into library_albums ${'$1, '.repeat(500)}`), {
        cause,
      }),
    )
    const a = sourceWithAlbums(
      'subsonic',
      [{ sourceArtistId: '1', name: 'Radiohead', mbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711' }],
      {
        '1': [{ sourceAlbumId: 'alb-1', sourceArtistId: '1', title: 'OK Computer' }],
      },
    )
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })

    const summary = await sync.syncForUser(1, { force: true })

    const result = summary.results[0]
    expect(result?.status).toBe('failed')
    if (result?.status !== 'failed') throw new Error('expected failed sync result')
    expect(result.error).toContain('duplicate key value violates unique constraint')
    expect(result.error).toContain('SQLSTATE 23505')
    expect(result.error).toContain('postgres://user:[redacted]@db/library')
    expect(result.error).not.toContain('Failed query')
    expect(result.error).not.toContain('s3cret')
    expect(result.error.length).toBeLessThanOrEqual(300)
    expect(recorder.fail).toHaveBeenCalledWith(1, result.error)
  })

  it('does not call replaceLibrarySnapshot when the source has no listAlbums capability', async () => {
    const a = source('plex')
    a.listArtists = vi.fn(async () => [
      { sourceArtistId: 'rk-1', name: 'Radiohead', mbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711' },
    ])

    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })

    await sync.syncForUser(1, { force: true })
    expect(store.replaceLibrarySnapshot).not.toHaveBeenCalled()
  })

  it('does not call listAlbums for matched artists with null mbid', async () => {
    const a = sourceWithAlbums('lidarr', [{ sourceArtistId: '1', name: 'Radiohead', mbid: null }], {
      '1': [{ sourceAlbumId: 'alb-1', sourceArtistId: '1', title: 'OK Computer' }],
    })

    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })

    const summary = await sync.syncForUser(1, { force: true })

    expect(summary.results[0]?.status).toBe('completed')
    expect(a.listAlbums).not.toHaveBeenCalled()
    expect(store.replaceLibrarySnapshot).toHaveBeenCalledWith(1, 'lidarr', expect.any(Array), [])
  })

  it('fails the sync without replacing the snapshot when album listing fails', async () => {
    const a = sourceWithAlbums(
      'lidarr',
      [{ sourceArtistId: '1', name: 'Radiohead', mbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711' }],
      {
        '1': [{ sourceAlbumId: 'alb-1', sourceArtistId: '1', title: 'OK Computer' }],
      },
    )
    a.listAlbums = vi.fn(async () => {
      throw new Error('album boom')
    })

    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient: {
        ...mbClient,
        getReleaseGroups: vi.fn(async () => [
          {
            id: '11111111-1111-1111-1111-111111111111',
            title: 'OK Computer',
            type: 'Album',
            firstReleaseDate: '1997-06-16',
          },
        ]),
      },
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })

    const summary = await sync.syncForUser(1, { force: true })

    expect(summary.results[0]).toMatchObject({ status: 'failed', error: 'album boom' })
    expect(store.replaceLibrarySnapshot).not.toHaveBeenCalled()
    expect(store.replaceLibraryArtists).not.toHaveBeenCalled()
    expect(recorder.fail).toHaveBeenCalledWith(1, 'album boom')
    expect(store.upsertLibrarySyncState).toHaveBeenLastCalledWith(1, 'lidarr', {
      lastSyncStatus: 'failed',
      lastSyncError: 'album boom',
    })
  })

  it('keeps the snapshot intact after mixed album listing results', async () => {
    const albumTaskSettled: string[] = []
    const albumTaskStarted: string[] = []
    const a: LibrarySource = {
      id: 'lidarr',
      name: 'lidarr',
      capabilities: ['listArtists', 'listAlbums'],
      userId: null,
      mbidQuality: 'high',
      listArtists: vi.fn(async () => [
        { sourceArtistId: '1', name: 'Radiohead', mbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711' },
        { sourceArtistId: '2', name: 'Portishead', mbid: '8f6bd1e4-fbe1-4f50-aa9b-94c450ec0a11' },
        { sourceArtistId: '3', name: 'Björk', mbid: '2dc91a0a-0e78-4e45-a0b7-7fbd9dbe8f5d' },
        {
          sourceArtistId: '4',
          name: 'Massive Attack',
          mbid: '9c0b5d7e-2f4a-4a55-8a0f-4fb1c5fd9d37',
        },
      ]),
      listAlbums: vi.fn(async (sourceArtistId: string) => {
        albumTaskStarted.push(sourceArtistId)
        if (sourceArtistId === '1') {
          throw new Error('album boom')
        }
        // Differing number of async yields simulates varying completion order
        // without relying on real-wall-clock setTimeout jitter.
        const yieldCount = sourceArtistId === '4' ? 1 : 3
        for (let i = 0; i < yieldCount; i++) await asyncYield()
        albumTaskSettled.push(sourceArtistId)
        return []
      }),
      testConnection: async () => ({ success: true, message: 'ok' }),
    }

    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })

    const summary = await sync.syncForUser(1, { force: true })

    expect(summary.results[0]).toMatchObject({ status: 'failed', error: 'album boom' })
    expect(albumTaskStarted).toEqual(['1', '2', '3', '4'])
    expect(albumTaskSettled).toContain('2')
    expect(albumTaskSettled).toContain('3')
    expect(albumTaskSettled).toContain('4')
    expect(store.replaceLibrarySnapshot).not.toHaveBeenCalled()
    expect(store.replaceLibraryArtists).not.toHaveBeenCalled()
    expect(recorder.fail).toHaveBeenCalledWith(1, 'album boom')
    expect(store.upsertLibrarySyncState).toHaveBeenLastCalledWith(1, 'lidarr', {
      lastSyncStatus: 'failed',
      lastSyncError: 'album boom',
    })
  })
})

it('uses the catalog cache for scheduled sync and bypasses it for force sync', async () => {
  const mbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
  const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          'release-groups': [
            {
              id: '11111111-1111-1111-1111-111111111111',
              title: 'OK Computer',
              'primary-type': 'Album',
              'secondary-types': [],
            },
          ],
          'release-group-count': 1,
        }),
      ),
  )
  try {
    const a = sourceWithAlbums('lidarr', [{ sourceArtistId: '1', name: 'Radiohead', mbid }], {
      '1': [{ sourceAlbumId: 'album-1', sourceArtistId: '1', title: 'OK Computer' }],
    })
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient: createMusicBrainzClient({ releaseGroupCache: createReleaseGroupCache() }),
      buildPerUserSources: async () => [a],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    for (const force of [false, false, true]) {
      expect((await sync.syncForUser(1, { force })).results[0]?.status).toBe('completed')
      expect(upstream).toHaveBeenCalledTimes(force ? 2 : 1)
    }
    expect(store.replaceLibrarySnapshot).toHaveBeenCalledTimes(3)
    const snapshots = vi.mocked(store.replaceLibrarySnapshot).mock.calls
    expect(snapshots[1]).toEqual(snapshots[0])
    expect(snapshots[2]).toEqual(snapshots[0])
  } finally {
    upstream.mockRestore()
  }
})

describe('Subsonic album hint snapshot safety', () => {
  it('keeps the snapshot when real album fetching fails despite an optional hint failure', async () => {
    const subsonic = createSubsonicLibrarySource(
      {
        getAllArtists: vi
          .fn()
          .mockResolvedValue([
            { id: '1', name: 'Bush', mbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711' },
          ]),
        getAllAlbums: vi.fn().mockRejectedValue(new Error('hint page failed')),
        getAlbumsForArtist: vi.fn().mockRejectedValue(new Error('album page failed')),
      } as never,
      1,
    )
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [subsonic],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    expect((await sync.syncForUser(1, { force: true })).results[0]).toMatchObject({
      status: 'failed',
      error: 'album page failed',
    })
    expect(store.replaceLibrarySnapshot).not.toHaveBeenCalled()
    expect(store.replaceLibraryArtists).not.toHaveBeenCalled()
  })

  it('syncs the complete artist and album snapshot when optional hints fail', async () => {
    const mbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
    const subsonic = createSubsonicLibrarySource(
      {
        getAllArtists: vi.fn().mockResolvedValue([{ id: '1', name: 'Bush', mbid }]),
        getAllAlbums: vi.fn().mockRejectedValue(new Error('hint page failed')),
        getAlbumsForArtist: vi
          .fn()
          .mockResolvedValue([{ id: 'album-1', artistId: '1', title: 'One' }]),
      } as never,
      1,
    )
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient,
      buildPerUserSources: async () => [subsonic],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    expect((await sync.syncForUser(1, { force: true })).results[0]?.status).toBe('completed')
    expect(store.replaceLibrarySnapshot).toHaveBeenCalledWith(
      1,
      'subsonic',
      [expect.objectContaining({ mbid, matchMethod: 'mbid' })],
      [expect.objectContaining({ sourceAlbumId: 'album-1', artistMbid: mbid, title: 'One' })],
    )
    expect(store.replaceLibraryArtists).not.toHaveBeenCalled()
    expect(recorder.fail).not.toHaveBeenCalled()
  })

  it('passes tagged Subsonic MBIDs directly through reconciliation', async () => {
    const mbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
    const subsonic = createSubsonicLibrarySource(
      {
        getAllArtists: vi.fn().mockResolvedValue([{ id: '1', name: 'Bush', mbid }]),
        getAllAlbums: vi.fn().mockResolvedValue([]),
        getAlbumsForArtist: vi.fn().mockResolvedValue([]),
      } as never,
      1,
    )
    const client = {
      searchArtist: vi.fn(),
      searchReleaseGroups: vi.fn(),
      getReleaseGroups: vi.fn().mockResolvedValue([]),
    }
    const sync = createSyncOrchestrator({
      store,
      recorder,
      mbClient: client,
      buildPerUserSources: async () => [subsonic],
      buildGlobalSources: async () => [],
      staleHours: 6,
    })
    expect((await sync.syncForUser(1, { force: true })).results[0]?.status).toBe('completed')
    expect(store.replaceLibrarySnapshot).toHaveBeenCalledWith(
      1,
      'subsonic',
      [expect.objectContaining({ mbid, matchMethod: 'mbid' })],
      [],
    )
    expect(client.searchArtist).not.toHaveBeenCalled()
    expect(client.searchReleaseGroups).not.toHaveBeenCalled()
  })
})
