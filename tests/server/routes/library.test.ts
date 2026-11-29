// @vitest-environment node

import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMusicBrainzClient } from '@/core/clients/musicbrainz'
import { createReleaseGroupCache } from '@/core/clients/release-group-cache'
import {
  type AlbumCoverageService,
  createAlbumCoverageService,
} from '@/core/library/album-coverage'
import { clearAllSessions, createSession } from '@/core/sessions'
import type { SettingsRow } from '@/db/queries/settings'
import type { AppDependencies } from '@/server'
import { createApp } from '@/server'
import { authGuard } from '@/server/middleware/auth'
import type { HonoEnv } from '@/server/types'
import { makeDeps as makeSharedDeps } from '../../helpers/test-app'

vi.mock('@/core/clients/lidarr', () => ({
  createLidarrClient: vi.fn(),
}))

import { createLidarrClient } from '@/core/clients/lidarr'

const artistMbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'

const mockChecks = [
  {
    id: 'missing-metadata',
    name: 'Missing Metadata',
    description: 'Artists in Lidarr with no genres and no image in local cache.',
    severity: 'warning',
    count: 0,
    items: [],
    fixable: true,
  },
]

const mockStats = {
  totalArtists: 10,
  totalAlbums: 0,
  monitoredArtists: 8,
  genreDistribution: [{ genre: 'Rock', count: 5 }],
  rootFolders: [{ path: '/music', freeSpace: 1000000 }],
}

const mockFixProgress = {
  checkId: 'unmonitored',
  total: 2,
  completed: 2,
  failed: 0,
  status: 'completed',
  errors: [],
}

function makeMockLibraryHealth(opts: { hasCached?: boolean; scanning?: boolean } = {}) {
  const state = opts.hasCached
    ? {
        checks: mockChecks,
        lastStartedAt: new Date('2026-04-13T10:00:00.000Z'),
        lastCompletedAt: new Date('2026-04-13T10:05:00.000Z'),
        lastError: null,
      }
    : null
  return {
    getLastResults: vi.fn(() => (opts.hasCached ? mockChecks : null)),
    getState: vi.fn(async () => state),
    runChecks: vi.fn(async () => mockChecks),
    startScan: vi.fn(),
    scanning: opts.scanning ?? false,
    fixCheck: vi.fn(async () => mockFixProgress),
    getStats: vi.fn(async () => mockStats),
  }
}

function zeroCounts() {
  return {
    total: 0,
    matchedMbid: 0,
    matchedNameExact: 0,
    matchedNameAnchored: 0,
    matchedDisambiguated: 0,
    unreconciledAmbiguous: 0,
    unreconciledNoCandidate: 0,
    cacheHits: 0,
    mbApiCalls: 0,
  }
}

function makeMockLibrarySync() {
  return {
    syncGlobal: vi.fn(async () => ({ userId: null, results: [] })),
    syncForUser: vi.fn(async () => ({ userId: 1, results: [] })),
    resolveSourceScope: vi.fn(async (userId: number) => ({ userId })),
    isRunning: vi.fn(() => false),
    syncSpecificSource: vi.fn(async () => ({
      source: 'plex',
      status: 'completed' as const,
      counts: zeroCounts(),
    })),
  }
}

function makeMockLibrarySyncStore() {
  return {
    replaceLibrarySnapshot: vi.fn(async () => zeroCounts()),
    replaceLibraryArtists: vi.fn(async () => zeroCounts()),
    findReconciledByNormalizedName: vi.fn(async () => []),
    getLibrarySyncState: vi.fn(async () => null),
    upsertLibrarySyncState: vi.fn(async () => {}),
    clearRunningSyncStates: vi.fn(async () => 0),
    getOverride: vi.fn(async () => null),
    getAllOverrides: vi.fn(async () => new Map()),
    upsertOverride: vi.fn(async () => {}),
    deleteOverride: vi.fn(async () => {}),
    bulkIgnoreArtists: vi.fn(async () => {}),
    getKnownMbidsForUser: vi.fn(async () => new Set<string>()),
    userHasAnySyncState: vi.fn(async () => false),
    userHasOwnSyncState: vi.fn(async () => false),
    listSyncStateForUser: vi.fn(async () => []),
    listUnreconciledForUser: vi.fn(async () => ({ items: [], total: 0 })),
    listUnreconciledAlbumsForUser: vi.fn(async () => ({ items: [], total: 0 })),
    listOwnedAlbumsForArtist: vi.fn(async () => []),
    upsertAlbumOverride: vi.fn(async () => {}),
    bulkIgnoreAlbums: vi.fn(async () => {}),
  }
}

function json(body: unknown, method = 'POST'): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

function makeAlbumCoverage() {
  return {
    artistMbid,
    ownedCount: 1,
    totalCount: 2,
    owned: [
      {
        albumMbid: '11111111-1111-1111-1111-111111111111',
        title: 'Dummy',
        releaseYear: 1991,
      },
    ],
    missing: [
      {
        albumMbid: '22222222-2222-2222-2222-222222222222',
        title: 'Hex',
        releaseYear: 1994,
      },
    ],
  }
}

function makeDeps(overrides: Partial<AppDependencies> = {}): AppDependencies {
  return makeSharedDeps({
    storeDb: {} as unknown as AppDependencies['storeDb'],
    scheduler: {} as AppDependencies['scheduler'],
    providerRegistry: {} as unknown as AppDependencies['providerRegistry'],
    getSettings: vi.fn(
      async () =>
        ({
          id: 1,
          lidarrUrl: 'http://lidarr:8686',
          lidarrApiKey: 'key',
          preferences: { qualityProfileId: 1, rootFolderId: 1 },
        }) as SettingsRow,
    ),
    getUserById: vi.fn(async () => ({
      id: 1,
      username: 'admin',
      isAdmin: true,
    })) as unknown as AppDependencies['getUserById'],
    getUserCount: vi.fn(async () => 0),
    libraryHealth: makeMockLibraryHealth() as unknown as AppDependencies['libraryHealth'],
    librarySync: makeMockLibrarySync() as unknown as AppDependencies['librarySync'],
    librarySyncStore: makeMockLibrarySyncStore() as unknown as AppDependencies['librarySyncStore'],
    albumCoverage: {
      getCoverageBatch: vi.fn(),
      getCoverageForArtist: vi.fn(async () => ({
        artistMbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711',
        ownedCount: 0,
        totalCount: 0,
        owned: [],
        missing: [],
      })),
    } as unknown as AppDependencies['albumCoverage'],
    ...overrides,
  })
}

const SESSION_TOKEN = 'library-session-token'

async function authedRequest(
  app: ReturnType<typeof createApp>,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  await createSession(1, SESSION_TOKEN)
  return app.request(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${SESSION_TOKEN}`,
      ...((init?.headers as Record<string, string> | undefined) ?? {}),
    },
  })
}

const mockLidarrClient = {
  getTags: vi.fn(async () => []),
  createTag: vi.fn(async (label: string) => ({ id: 1, label })),
  getCommand: vi.fn(async () => ({ id: 0, name: '', status: '' })),
  getManualImport: vi.fn(async () => []),
  updateManualImport: vi.fn(async () => []),
  manualImport: vi.fn(async () => ({ id: 0, name: '', status: '' })),
  getTracks: vi.fn(async () => []),
  addArtist: vi.fn(),
  getQualityProfiles: vi.fn(async () => []),
  getMetadataProfiles: vi.fn(async () => []),
  getRootFolders: vi.fn(async () => []),
  getArtists: vi.fn(async () => []),
  findArtistByMbid: vi.fn(async () => null),
  lookupArtist: vi.fn(async () => []),
  lookupAlbum: vi.fn(async () => null),
  getAlbums: vi.fn(async () => []),
  getWantedMissing: vi.fn(async () => []),
  setArtistsMonitored: vi.fn(async () => []),
  setAlbumsMonitored: vi.fn(async () => []),
  triggerCommand: vi.fn(async () => ({ id: 0, name: '', status: '' })),
  canListPath: vi.fn(async () => true),
  testConnection: vi.fn(async () => ({ success: true, message: 'ok' })),
}

beforeEach(() => {
  vi.mocked(createLidarrClient).mockReturnValue(
    mockLidarrClient as ReturnType<typeof createLidarrClient>,
  )
  vi.clearAllMocks()
  vi.mocked(createLidarrClient).mockReturnValue(
    mockLidarrClient as ReturnType<typeof createLidarrClient>,
  )
})

afterEach(async () => {
  delete process.env.DIGARR_AUTH_TOKEN
  await clearAllSessions()
})

async function createMountedAppWithLegacyToken(
  token: string,
  overrides: Partial<AppDependencies> = {},
) {
  vi.resetModules()
  process.env.DIGARR_AUTH_TOKEN = token
  const { createApp: createMountedApp } = await import('@/server')
  return createMountedApp(makeDeps(overrides))
}

describe('GET /api/v1/library/health', () => {
  it('returns cached results, persisted timestamps, and the configured interval', async () => {
    const libraryHealth = makeMockLibraryHealth({
      hasCached: true,
    }) as unknown as AppDependencies['libraryHealth']
    const app = createApp(makeDeps({ libraryHealth }))
    const res = await authedRequest(app, '/api/v1/library/health')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.scanning).toBe(false)
    expect(body.checks).toHaveLength(1)
    expect(body.checks[0].id).toBe('missing-metadata')
    expect(body.lastStartedAt).toBe('2026-04-13T10:00:00.000Z')
    expect(body.lastCompletedAt).toBe('2026-04-13T10:05:00.000Z')
    expect(body.syncIntervalHours).toBe(6)
  })

  it('returns empty checks when no cache', async () => {
    const libraryHealth = makeMockLibraryHealth({
      hasCached: false,
    }) as unknown as AppDependencies['libraryHealth']
    const app = createApp(makeDeps({ libraryHealth }))
    const res = await authedRequest(app, '/api/v1/library/health')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.scanning).toBe(false)
    expect(body.checks).toHaveLength(0)
  })
})

describe('POST /api/v1/library/health/scan', () => {
  it('starts a background scan and returns 202', async () => {
    const libraryHealth = makeMockLibraryHealth({
      hasCached: true,
    }) as unknown as AppDependencies['libraryHealth']
    const app = createApp(makeDeps({ libraryHealth }))
    const res = await authedRequest(app, '/api/v1/library/health/scan', { method: 'POST' })
    expect(res.status).toBe(202)
    const body = await res.json()
    expect(body.scanning).toBe(true)
    expect((libraryHealth.startScan as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1)
  })
})

describe('POST /api/v1/library/health/:checkId/fix', () => {
  it('triggers fix for a valid check ID', async () => {
    const libraryHealth = makeMockLibraryHealth() as unknown as AppDependencies['libraryHealth']
    const app = createApp(makeDeps({ libraryHealth }))
    const res = await authedRequest(app, '/api/v1/library/health/unmonitored/fix', {
      method: 'POST',
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.checkId).toBe('unmonitored')
    expect(body.status).toBe('completed')
    const fixCalls = (libraryHealth.fixCheck as ReturnType<typeof vi.fn>).mock.calls
    expect(fixCalls).toHaveLength(1)
    expect(fixCalls[0]?.[0]).toBe('unmonitored')
  })

  it('returns 400 for invalid check ID', async () => {
    const app = createApp(makeDeps())
    const res = await authedRequest(app, '/api/v1/library/health/totally-bogus/fix', {
      method: 'POST',
    })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('Invalid check ID')
  })

  it('returns 400 when fixCheck throws', async () => {
    const libraryHealth = {
      ...makeMockLibraryHealth(),
      fixCheck: vi.fn(async () => {
        throw new Error('duplicate-artists check is not fixable')
      }),
    } as unknown as AppDependencies['libraryHealth']
    const app = createApp(makeDeps({ libraryHealth }))
    const res = await authedRequest(app, '/api/v1/library/health/duplicate-artists/fix', {
      method: 'POST',
    })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('An unexpected error occurred')
  })

  it('accepts missing-wikidata as a valid check ID', async () => {
    const libraryHealth = {
      ...makeMockLibraryHealth(),
      fixCheck: vi.fn(async () => ({
        checkId: 'missing-wikidata',
        total: 1,
        completed: 1,
        failed: 0,
        status: 'completed',
        errors: [],
      })),
    } as unknown as AppDependencies['libraryHealth']
    const app = createApp(makeDeps({ libraryHealth }))
    const res = await authedRequest(app, '/api/v1/library/health/missing-wikidata/fix', {
      method: 'POST',
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.checkId).toBe('missing-wikidata')
  })
})

describe('GET /api/v1/library/stats', () => {
  it('returns library statistics', async () => {
    const app = createApp(makeDeps())
    const res = await authedRequest(app, '/api/v1/library/stats')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.totalArtists).toBe(10)
    expect(body.monitoredArtists).toBe(8)
    expect(body.genreDistribution).toHaveLength(1)
    expect(body.rootFolders).toHaveLength(1)
  })
})

function makeMockWarmer() {
  return {
    warmInBackground: vi.fn(),
    getStatus: vi.fn((mbid: string) => (mbid === 'mbid-1' ? 'warm' : 'unknown')),
    isWarm: vi.fn(),
    warm: vi.fn(),
    warmBatch: vi.fn(),
  }
}

describe('POST /api/v1/library/warm', () => {
  it('queues background warming and returns 202', async () => {
    const mockWarmer = makeMockWarmer()
    const app = createApp(
      makeDeps({ skyhookWarmer: mockWarmer as unknown as AppDependencies['skyhookWarmer'] }),
    )
    const res = await authedRequest(
      app,
      '/api/v1/library/warm',
      json({ mbids: ['mbid-1', 'mbid-2'] }),
    )
    expect(res.status).toBe(202)
    const body = await res.json()
    expect(body.queued).toBe(2)
    const warmCalls = mockWarmer.warmInBackground.mock.calls
    expect(warmCalls).toHaveLength(2)
    expect(warmCalls[0]?.[0]).toBe('mbid-1')
    expect(warmCalls[1]?.[0]).toBe('mbid-2')
  })

  it('returns 400 when warmer not available', async () => {
    const app = createApp(makeDeps({ skyhookWarmer: null }))
    const res = await authedRequest(app, '/api/v1/library/warm', json({ mbids: ['mbid-1'] }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/not available/i)
  })

  it.each([{}, { mbids: [] }])('rejects missing or empty warm MBIDs: %j', async (fields) => {
    const skyhookWarmer = makeMockWarmer() as unknown as AppDependencies['skyhookWarmer']
    const app = createApp(makeDeps({ skyhookWarmer }))
    const res = await authedRequest(app, '/api/v1/library/warm', json(fields))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.toLowerCase()).toContain('mbids')
  })

  it('limits batch to 50 MBIDs', async () => {
    const mockWarmer = makeMockWarmer()
    const app = createApp(
      makeDeps({ skyhookWarmer: mockWarmer as unknown as AppDependencies['skyhookWarmer'] }),
    )
    const mbids = Array.from({ length: 60 }, (_, i) => `mbid-${i}`)
    const res = await authedRequest(app, '/api/v1/library/warm', json({ mbids }))
    expect(res.status).toBe(202)
    const body = await res.json()
    expect(body.queued).toBe(50)
    expect(mockWarmer.warmInBackground.mock.calls).toHaveLength(50)
  })
})

describe('GET /api/v1/library/warm/status', () => {
  it('returns statuses for requested MBIDs', async () => {
    const skyhookWarmer = makeMockWarmer() as unknown as AppDependencies['skyhookWarmer']
    const app = createApp(makeDeps({ skyhookWarmer }))
    const res = await authedRequest(app, '/api/v1/library/warm/status?mbids=mbid-1,mbid-2')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.statuses['mbid-1']).toBe('warm')
    expect(body.statuses['mbid-2']).toBe('unknown')
  })

  it.each([
    ['no warmer', false, '?mbids=mbid-1'],
    ['no MBIDs', true, ''],
  ] as const)('returns empty warm statuses for %s', async (_case, available, query) => {
    const skyhookWarmer = (available
      ? makeMockWarmer()
      : null) as unknown as AppDependencies['skyhookWarmer']
    const app = createApp(makeDeps({ skyhookWarmer }))
    const res = await authedRequest(app, `/api/v1/library/warm/status${query}`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.statuses).toEqual({})
  })
})

import { libraryRoutes } from '@/server/routes/library'

type SyncAppOptions = {
  authSkipped?: boolean
  userId?: number
  isAdmin?: boolean
  getUserById?: AppDependencies['getUserById']
  albumCoverageOverride?: Partial<AlbumCoverageService>
}

function makeSyncApp(
  librarySyncOverride?: Record<string, unknown>,
  librarySyncStoreOverride?: Record<string, unknown>,
  options: SyncAppOptions = {},
) {
  const librarySync = {
    ...makeMockLibrarySync(),
    ...librarySyncOverride,
  } as unknown as AppDependencies['librarySync']
  const librarySyncStore = {
    ...makeMockLibrarySyncStore(),
    ...librarySyncStoreOverride,
  } as unknown as AppDependencies['librarySyncStore']
  const albumCoverage = {
    getCoverageBatch: vi.fn(async () => ({ coverage: {}, pending: [] })),
    getCoverageForArtist: vi.fn(async (userId: number, artistMbid: string) => ({
      artistMbid,
      ownedCount: 0,
      totalCount: 0,
      owned: [],
      missing: [],
      userId,
    })),
    ...options.albumCoverageOverride,
  }
  const getUserById =
    options.getUserById ??
    (vi.fn(async () => ({
      isAdmin: options.isAdmin ?? true,
    })) as unknown as AppDependencies['getUserById'])
  const routeDeps = {
    libraryHealth: makeMockLibraryHealth() as unknown as AppDependencies['libraryHealth'],
    skyhookWarmer: null,
    librarySync,
    librarySyncStore,
    getSettings: vi.fn(async () => ({ librarySyncIntervalHours: 6 })),
    albumCoverage,
    getUserById,
  } as Parameters<typeof libraryRoutes>[0] & {
    albumCoverage: typeof albumCoverage
    getUserById: AppDependencies['getUserById']
  }
  const app = new Hono<HonoEnv>()
  app.use('*', async (c, next) => {
    c.set('authSkipped', options.authSkipped ?? false)
    if (options.userId !== undefined ? options.userId : 42) {
      c.set('userId', options.userId ?? 42)
    }
    return next()
  })
  app.route('/', libraryRoutes(routeDeps))
  return { app, librarySync, librarySyncStore, albumCoverage, getUserById }
}

describe('GET /api/v1/library/sources', () => {
  it('returns sync state rows for the authed user', async () => {
    const mockRows = [
      {
        userId: 42,
        source: 'plex',
        lastSyncStartedAt: null,
        lastSyncCompletedAt: null,
        lastSyncStatus: 'completed',
        lastSyncError: null,
        lastSyncCounts: null,
      },
      {
        userId: null,
        source: 'lidarr',
        lastSyncStartedAt: null,
        lastSyncCompletedAt: null,
        lastSyncStatus: null,
        lastSyncError: null,
        lastSyncCounts: null,
      },
    ]
    const { app, librarySyncStore } = makeSyncApp(undefined, {
      listSyncStateForUser: vi.fn(async () => mockRows),
    })
    const res = await authedRequest(app, '/api/v1/library/sources')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.sources).toHaveLength(2)
    expect(body.sources[0].source).toBe('plex')
    expect(body.sources[1].source).toBe('lidarr')
    expect(
      (librarySyncStore.listSyncStateForUser as ReturnType<typeof vi.fn>).mock.calls[0]?.[0],
    ).toBe(42)
  })
})

describe('POST /api/v1/library/sync', () => {
  const resolveUser = vi.fn(async (userId: number) => ({ userId }))

  it('returns 202 for Sync all before the sync finishes, global before user', async () => {
    const order: string[] = []
    let releaseGlobal: () => void = () => {}
    const syncGlobal = vi.fn(async () => {
      order.push('global')
      await new Promise<void>((r) => {
        releaseGlobal = r
      })
      return { userId: null, results: [] }
    })
    const syncForUser = vi.fn(async () => {
      order.push('user')
      return { userId: 1, results: [] }
    })
    const { app } = makeSyncApp({ syncForUser, syncGlobal })

    const res = await authedRequest(app, '/api/v1/library/sync', json({}))

    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ status: 'started' })
    expect(syncForUser).not.toHaveBeenCalled()

    // A second Sync all while the first is running is rejected.
    const dup = await authedRequest(app, '/api/v1/library/sync', json({}))
    expect(dup.status).toBe(409)
    expect((await dup.json()).code).toBe('errors.library.syncAlreadyRunning')
    expect(syncGlobal).toHaveBeenCalledTimes(1)

    releaseGlobal()
    await vi.waitFor(() => expect(syncForUser).toHaveBeenCalledWith(42, { force: true }))
    expect(order).toEqual(['global', 'user'])
  })

  it('starts a single source in the background under the resolved scope', async () => {
    let release: () => void = () => {}
    const syncSpecificSource = vi.fn(
      () =>
        new Promise<unknown>((r) => {
          release = () => r({ source: 'plex', status: 'completed', counts: zeroCounts() })
        }),
    )
    const resolveSourceScope = vi.fn(async () => ({ userId: null }))
    const { app } = makeSyncApp({ syncSpecificSource, resolveSourceScope, isRunning: () => false })

    const res = await authedRequest(app, '/api/v1/library/sync', json({ source: 'plex' }))

    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ source: 'plex', status: 'started' })
    expect(resolveSourceScope).toHaveBeenCalledWith(42, 'plex')
    expect(syncSpecificSource).toHaveBeenCalledWith(null, 'plex', { force: true })
    release()
  })

  it('returns 404 when the source is not configured and 409 when it is already running', async () => {
    const syncSpecificSource = vi.fn()
    const notConfigured = makeSyncApp({
      syncSpecificSource,
      resolveSourceScope: vi.fn(async () => null),
    })
    const missing = await authedRequest(
      notConfigured.app,
      '/api/v1/library/sync',
      json({ source: 'plex' }),
    )
    expect(missing.status).toBe(404)

    const running = makeSyncApp({
      syncSpecificSource,
      resolveSourceScope: resolveUser,
      isRunning: () => true,
    })
    const dup = await authedRequest(running.app, '/api/v1/library/sync', json({ source: 'plex' }))
    expect(dup.status).toBe(409)
    expect(syncSpecificSource).not.toHaveBeenCalled()
  })

  it('catches a background failure instead of leaking an unhandled rejection', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const syncSpecificSource = vi.fn(async () => {
      throw new Error('boom')
    })
    const { app } = makeSyncApp({
      syncSpecificSource,
      resolveSourceScope: resolveUser,
      isRunning: () => false,
    })

    const res = await authedRequest(app, '/api/v1/library/sync', json({ source: 'plex' }))

    expect(res.status).toBe(202)
    await vi.waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith('[library/sync] plex error:', 'boom'),
    )
    errorSpy.mockRestore()
  })

  it('POST /api/v1/library/overrides returns 400 (not 500) when body is JSON null', async () => {
    const { app } = makeSyncApp()
    const res = await authedRequest(app, '/api/v1/library/overrides', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    })
    expect(res.status).toBe(400)
  })
})

describe.each(['/api/v1/library/unreconciled', '/api/v1/library/unreconciled-albums'])(
  '%s pagination',
  (path) => {
    it('passes the bounded page and returns its total', async () => {
      const { app, librarySyncStore } = makeSyncApp()
      const response = await authedRequest(app, `${path}?limit=20&offset=40`)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ items: [], total: 0 })
      const query = path.endsWith('-albums')
        ? librarySyncStore.listUnreconciledAlbumsForUser
        : librarySyncStore.listUnreconciledForUser
      expect(query).toHaveBeenCalledWith(42, { limit: 20, offset: 40 })
    })
    it.each(['limit=0', 'limit=501', 'offset=-1', 'offset=1.5'])(
      'rejects invalid %s',
      async (query) => {
        const { app } = makeSyncApp()
        expect((await authedRequest(app, `${path}?${query}`)).status).toBe(400)
      },
    )
  },
)

describe('GET /api/v1/library/unreconciled', () => {
  it('returns unreconciled rows for the authed user', async () => {
    const mockItems = [
      {
        id: 1,
        userId: 42,
        source: 'plex',
        sourceArtistId: 'plex-123',
        name: 'Unknown Artist',
        nameNormalized: 'unknown artist',
        mbid: null,
        matchMethod: null,
        matchConfidence: null,
        genres: null,
        syncedAt: new Date(),
      },
    ]
    const { app, librarySyncStore } = makeSyncApp(undefined, {
      listUnreconciledForUser: vi.fn(async () => ({ items: mockItems, total: mockItems.length })),
    })
    const res = await authedRequest(app, '/api/v1/library/unreconciled')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].source).toBe('plex')
    expect(
      (librarySyncStore.listUnreconciledForUser as ReturnType<typeof vi.fn>).mock.calls[0]?.[0],
    ).toBe(42)
  })

  it('normalizes override skips without changing artist row fields', async () => {
    const item = {
      id: 9,
      userId: 42,
      source: 'plex',
      sourceArtistId: 'plex-override',
      name: 'Skipped Artist',
      nameNormalized: 'skipped artist',
      mbid: null,
      matchMethod: null,
      matchConfidence: null,
      unreconciledReason: 'override_skip',
      genres: ['rock'],
      syncedAt: new Date('2026-07-22T10:00:00.000Z'),
      lastGapCheckAt: null,
    }
    const { app } = makeSyncApp(undefined, {
      listUnreconciledForUser: vi.fn(async () => ({ items: [item], total: 1 })),
    })

    const res = await authedRequest(app, '/api/v1/library/unreconciled')

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      items: [{ ...item, unreconciledReason: null, syncedAt: item.syncedAt.toISOString() }],
      total: 1,
    })
  })
})

describe('GET /api/v1/library/album-coverage/:artistMbid', () => {
  it('returns an empty studio album listing for the current user', async () => {
    const { app, albumCoverage } = makeSyncApp(undefined, undefined, { userId: 73 })

    const res = await authedRequest(app, `/api/v1/library/album-coverage/${artistMbid}`)

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ownedCount: 0, totalCount: 0, missing: [] })
    expect(albumCoverage.getCoverageForArtist).toHaveBeenCalledWith(73, artistMbid)
  })

  it('returns a failure rather than an empty listing when coverage fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { app } = makeSyncApp(undefined, undefined, {
        albumCoverageOverride: {
          getCoverageForArtist: vi.fn().mockRejectedValue(new Error('upstream unavailable')),
        },
      })
      const res = await authedRequest(app, `/api/v1/library/album-coverage/${artistMbid}`)
      expect(res.status).toBe(500)
      expect(await res.text()).not.toContain('upstream unavailable')
    } finally {
      log.mockRestore()
    }
  })

  it('returns owned and missing studio albums for the current user', async () => {
    const coverage = makeAlbumCoverage()
    const { app, albumCoverage } = makeSyncApp(undefined, undefined, {
      albumCoverageOverride: {
        getCoverageForArtist: vi.fn(async () => coverage),
      },
    })

    const res = await authedRequest(app, `/api/v1/library/album-coverage/${artistMbid}`)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual(coverage)
    expect(albumCoverage.getCoverageForArtist).toHaveBeenCalledWith(42, artistMbid)
  })

  it('allows non-admin authenticated users through the real app mount', async () => {
    const token = 'library-session-token'
    const coverage = makeAlbumCoverage()
    await createSession(7, token)
    const app = createApp(
      makeDeps({
        getUserCount: vi.fn(async () => 1),
        getUserById: vi.fn(async () => ({
          id: 7,
          username: 'listener',
          isAdmin: false,
        })) as unknown as AppDependencies['getUserById'],
        albumCoverage: {
          getCoverageBatch: vi.fn(),
          getCoverageForArtist: vi.fn(async () => coverage),
        },
      }),
    )

    const res = await authedRequest(app, `/api/v1/library/album-coverage/${artistMbid}`, {
      headers: { Authorization: `Bearer ${token}` },
    })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual(coverage)
  })
})

describe('POST /api/v1/library/album-coverage', () => {
  const path = '/api/v1/library/album-coverage'
  const pendingMbid = 'c527d76c-a7da-4307-afb6-f383ea3094d8'

  it('limits batches to 60 per minute per account across client addresses', async () => {
    let now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const getCoverageBatch = vi.fn(async () => ({ coverage: {}, pending: [] }))
    const app = createApp(
      makeDeps({
        getUserCount: async () => 2,
        albumCoverage: { getCoverageBatch, getCoverageForArtist: vi.fn() },
      }),
    )
    await createSession(1, SESSION_TOKEN)
    await createSession(2, 'second-library-session')

    function request(token: string, remoteAddress = '192.0.2.1') {
      return app.request(
        path,
        {
          ...json({ artistMbids: [artistMbid] }),
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        },
        { remoteAddress },
      )
    }

    try {
      for (let count = 0; count < 60; count += 1) {
        expect((await request(SESSION_TOKEN)).status).toBe(200)
      }
      const rejected = await request(SESSION_TOKEN, '192.0.2.2')
      expect(rejected.status).toBe(429)
      expect(rejected.headers.get('Retry-After')).toBe('60')
      expect(getCoverageBatch).toHaveBeenCalledTimes(60)
      expect((await request('second-library-session')).status).toBe(200)
      now += 60_000
      expect((await request(SESSION_TOKEN)).status).toBe(200)
    } finally {
      clock.mockRestore()
    }
  })

  it('returns cached coverage and resolves pending artists in the background', async () => {
    const releaseGroupCache = createReleaseGroupCache()
    const catalog = makeAlbumCoverage()
    releaseGroupCache.set(
      artistMbid,
      [...catalog.owned, ...catalog.missing].map((album) => ({
        id: album.albumMbid,
        title: album.title,
        type: 'Album',
        secondaryTypes: [],
        firstReleaseDate: String(album.releaseYear),
      })),
    )
    const [ownedAlbum] = catalog.owned
    if (!ownedAlbum) throw new Error('Expected owned album fixture')
    const listOwnedAlbumsForArtist = vi.fn(async (_userId: number, mbid: string) =>
      mbid === artistMbid
        ? [{ ...ownedAlbum, source: 'lidarr', sourceAlbumId: '1', primaryType: 'Album' }]
        : [],
    )
    const mbClient = createMusicBrainzClient({ releaseGroupCache })
    const service = createAlbumCoverageService({ store: { listOwnedAlbumsForArtist }, mbClient })
    const { app } = makeSyncApp(undefined, undefined, {
      albumCoverageOverride: service,
      userId: 73,
    })
    const upstream = vi.fn<typeof fetch>()
    let finish: (response: Response) => void = () => {
      throw new Error('MusicBrainz fetch did not start')
    }
    upstream.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve
      }),
    )
    vi.stubGlobal('fetch', upstream)
    try {
      const request = json({ artistMbids: [artistMbid.toUpperCase(), pendingMbid, artistMbid] })
      const initial = await authedRequest(app, path, request)
      expect(initial.status).toBe(200)
      await expect(initial.json()).resolves.toEqual({
        coverage: { [artistMbid]: catalog },
        pending: [pendingMbid],
      })
      expect(listOwnedAlbumsForArtist).toHaveBeenCalledExactlyOnceWith(73, artistMbid)

      const repeat = await authedRequest(app, path, json({ artistMbids: [pendingMbid] }))
      await expect(repeat.json()).resolves.toEqual({ coverage: {}, pending: [pendingMbid] })
      await vi.waitFor(() => expect(upstream).toHaveBeenCalledOnce())

      const lookup = mbClient.getReleaseGroups(pendingMbid)
      finish(Response.json({ 'release-groups': [], 'release-group-count': 0 }))
      await lookup
      const settled = await authedRequest(app, path, json({ artistMbids: [pendingMbid] }))
      await expect(settled.json()).resolves.toEqual({
        coverage: {
          [pendingMbid]: {
            artistMbid: pendingMbid,
            ownedCount: 0,
            totalCount: 0,
            owned: [],
            missing: [],
          },
        },
        pending: [],
      })
      expect(upstream).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([
    { artistMbids: ['invalid'] },
    { artistMbids: [] },
    { artistMbids: Array.from({ length: 51 }, () => artistMbid) },
    { artistMbids: [artistMbid], extra: true },
  ])('rejects an invalid batch %# before reading catalogs', async (body) => {
    const { app, albumCoverage } = makeSyncApp()
    const response = await authedRequest(app, path, json(body))
    expect(response.status).toBe(400)
    expect(albumCoverage.getCoverageBatch).not.toHaveBeenCalled()
  })

  it('accepts a read-scope personal token and forwards its user ID', async () => {
    const getCoverageBatch = vi.fn(async () => ({ coverage: {}, pending: [artistMbid] }))
    const { app: routes } = makeSyncApp(undefined, undefined, {
      userId: 0,
      albumCoverageOverride: { getCoverageBatch },
    })
    const app = new Hono<HonoEnv>()
    app.use(
      '*',
      authGuard({
        hasUsers: async () => true,
        isSetupComplete: async () => true,
        resolveApiToken: async () => ({ userId: 23, scope: 'read' }),
      }),
    )
    app.route('/', routes)
    const response = await authedRequest(app, path, {
      ...json({ artistMbids: [artistMbid] }),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer dga_read' },
    })
    expect(response.status).toBe(200)
    expect(getCoverageBatch).toHaveBeenCalledExactlyOnceWith(23, [artistMbid])
  })
})

describe('Mounted library admin gating', () => {
  it('blocks non-admin users from library maintenance endpoints in the real app mount', async () => {
    const token = 'library-maintenance-session-token'
    await createSession(9, token)
    const libraryHealth = makeMockLibraryHealth()
    const app = createApp(
      makeDeps({
        getUserCount: vi.fn(async () => 1),
        getUserById: vi.fn(async () => ({
          id: 9,
          username: 'listener',
          isAdmin: false,
        })) as unknown as AppDependencies['getUserById'],
        libraryHealth: libraryHealth as unknown as AppDependencies['libraryHealth'],
      }),
    )

    const res = await authedRequest(app, '/api/v1/library/health/scan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    })

    expect(res.status).toBe(403)
    expect((libraryHealth.startScan as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0)
  })
})

describe('Mounted library legacy-token gating', () => {
  it('rejects legacy-token auth for admin-only library maintenance even when user 1 is admin', async () => {
    const token = 'legacy-library-token'
    const libraryHealth = makeMockLibraryHealth()
    const app = await createMountedAppWithLegacyToken(token, {
      getUserById: vi.fn(async () => ({
        id: 1,
        username: 'admin',
        isAdmin: true,
      })) as unknown as AppDependencies['getUserById'],
      libraryHealth: libraryHealth as unknown as AppDependencies['libraryHealth'],
    })

    const res = await authedRequest(app, '/api/v1/library/health', {
      headers: { Authorization: `Bearer ${token}` },
    })

    expect(res.status).toBe(403)
    expect((libraryHealth.getLastResults as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0)
  })

  it('rejects legacy-token auth for per-user library sources', async () => {
    const token = 'legacy-library-token'
    const app = await createMountedAppWithLegacyToken(token)

    const res = await authedRequest(app, '/api/v1/library/sources', {
      headers: { Authorization: `Bearer ${token}` },
    })

    expect(res.status).toBe(403)
    expect(res.headers.get('content-type')).toContain('application/problem+json')
    await expect(res.json()).resolves.toMatchObject({
      type: '/problems/session-auth-required',
      title: 'Session authentication required',
      status: 403,
      code: 'errors.auth.notAuthenticated',
    })
  })

  it.each(['GET', 'POST'])('rejects legacy-token auth for %s album coverage', async (method) => {
    const token = 'legacy-library-token'
    const app = await createMountedAppWithLegacyToken(token, {
      albumCoverage: {
        getCoverageBatch: vi.fn(),
        getCoverageForArtist: vi.fn(async () => ({
          artistMbid,
          ownedCount: 0,
          totalCount: 0,
          owned: [],
          missing: [],
        })),
      },
    })

    const path = '/api/v1/library/album-coverage'
    const res = await authedRequest(app, method === 'GET' ? `${path}/${artistMbid}` : path, {
      ...(method === 'POST' ? json({ artistMbids: [artistMbid] }) : {}),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    })

    expect(res.status).toBe(403)
    expect(res.headers.get('content-type')).toContain('application/problem+json')
    await expect(res.json()).resolves.toMatchObject({
      type: '/problems/session-auth-required',
      title: 'Session authentication required',
      status: 403,
      code: 'errors.auth.notAuthenticated',
    })
  })
})

describe('GET /api/v1/library/unreconciled-albums', () => {
  it('returns unreconciled album rows for admins', async () => {
    const mockItems = [
      {
        id: 1,
        userId: 42,
        source: 'plex',
        sourceArtistId: 'artist-1',
        sourceAlbumId: 'album-1',
        title: 'Unknown Album',
        titleNormalized: 'unknown album',
        albumMbid: null,
        artistMbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711',
        primaryType: 'Album',
        releaseYear: 1991,
        syncedAt: new Date(),
      },
    ]
    const { app, librarySyncStore } = makeSyncApp(undefined, {
      listUnreconciledAlbumsForUser: vi.fn(async () => ({
        items: mockItems,
        total: mockItems.length,
      })),
    })

    const res = await authedRequest(app, '/api/v1/library/unreconciled-albums')

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].sourceAlbumId).toBe('album-1')
    expect(
      (librarySyncStore.listUnreconciledAlbumsForUser as ReturnType<typeof vi.fn>).mock
        .calls[0]?.[0],
    ).toBe(42)
  })

  it('normalizes override skips without changing album row fields', async () => {
    const item = {
      id: 9,
      userId: 42,
      source: 'plex',
      sourceArtistId: 'artist-override',
      sourceAlbumId: 'album-override',
      title: 'Skipped Album',
      titleNormalized: 'skipped album',
      albumMbid: null,
      artistMbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711',
      primaryType: 'Album',
      releaseYear: 1991,
      matchMethod: null,
      matchConfidence: null,
      unreconciledReason: 'override_skip',
      syncedAt: new Date('2026-07-22T10:00:00.000Z'),
    }
    const { app } = makeSyncApp(undefined, {
      listUnreconciledAlbumsForUser: vi.fn(async () => ({ items: [item], total: 1 })),
    })

    const res = await authedRequest(app, '/api/v1/library/unreconciled-albums')

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      items: [{ ...item, unreconciledReason: null, syncedAt: item.syncedAt.toISOString() }],
      total: 1,
    })
  })
})

describe('POST /api/v1/library/overrides', () => {
  it('calls upsertOverride with correct args and returns ok', async () => {
    const { app, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(
      app,
      '/api/v1/library/overrides',
      json({
        source: 'plex',
        sourceArtistId: 'plex-123',
        correctMbid: '123e4567-e89b-12d3-a456-426614174000',
        note: 'manual fix',
      }),
    )
    expect(res.status).toBe(204)
    expect(librarySyncStore.upsertOverride as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(
      42,
      'plex',
      'plex-123',
      '123e4567-e89b-12d3-a456-426614174000',
      'manual fix',
    )
  })

  it('coerces empty string correctMbid to null', async () => {
    const { app, librarySyncStore } = makeSyncApp()
    await authedRequest(
      app,
      '/api/v1/library/overrides',
      json({ source: 'plex', sourceArtistId: 'plex-123', correctMbid: '' }),
    )
    expect(librarySyncStore.upsertOverride as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(
      42,
      'plex',
      'plex-123',
      null,
      undefined,
    )
  })

  it('returns 400 when correctMbid is not a UUID', async () => {
    const { app, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(
      app,
      '/api/v1/library/overrides',
      json({
        source: 'plex',
        sourceArtistId: 'plex-123',
        correctMbid: 'not-a-uuid',
      }),
    )

    expect(res.status).toBe(400)
    expect(librarySyncStore.upsertOverride as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })

  it('returns 400 when source is missing', async () => {
    const { app } = makeSyncApp()
    const res = await authedRequest(
      app,
      '/api/v1/library/overrides',
      json({ sourceArtistId: 'plex-123' }),
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/source/i)
  })
})

describe('POST /api/v1/library/album-overrides', () => {
  it('calls upsertAlbumOverride with correct args for admins', async () => {
    const { app, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(
      app,
      '/api/v1/library/album-overrides',
      json({
        source: 'plex',
        sourceAlbumId: 'album-1',
        correctAlbumMbid: '123e4567-e89b-12d3-a456-426614174000',
        note: 'manual album fix',
      }),
    )

    expect(res.status).toBe(204)
    expect(librarySyncStore.upsertAlbumOverride as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(
      42,
      'plex',
      'album-1',
      '123e4567-e89b-12d3-a456-426614174000',
      'manual album fix',
    )
  })

  it('returns 400 when correctAlbumMbid is not a UUID', async () => {
    const { app, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(
      app,
      '/api/v1/library/album-overrides',
      json({
        source: 'plex',
        sourceAlbumId: 'album-1',
        correctAlbumMbid: 'not-a-uuid',
      }),
    )

    expect(res.status).toBe(400)
    expect(librarySyncStore.upsertAlbumOverride as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })

  it('returns 400 when sourceAlbumId is missing', async () => {
    const { app, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(
      app,
      '/api/v1/library/album-overrides',
      json({
        source: 'plex',
        correctAlbumMbid: '123e4567-e89b-12d3-a456-426614174000',
      }),
    )

    expect(res.status).toBe(400)
    expect(librarySyncStore.upsertAlbumOverride as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })

  it('returns 403 for non-admin users', async () => {
    const { app, librarySyncStore } = makeSyncApp(undefined, undefined, { isAdmin: false })
    const res = await authedRequest(
      app,
      '/api/v1/library/album-overrides',
      json({
        source: 'plex',
        sourceAlbumId: 'album-1',
        correctAlbumMbid: '123e4567-e89b-12d3-a456-426614174000',
      }),
    )

    expect(res.status).toBe(403)
    expect(librarySyncStore.upsertAlbumOverride as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })
})

describe('POST /api/v1/library/overrides/bulk-ignore', () => {
  const items = [
    { source: 'plex', sourceArtistId: 'artist-1' },
    { source: 'jellyfin', sourceArtistId: 'artist-2' },
  ]

  it('stores artist ignores for admins without triggering sync', async () => {
    const { app, librarySync, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(app, '/api/v1/library/overrides/bulk-ignore', json({ items }))

    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(librarySyncStore.bulkIgnoreArtists as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(
      42,
      items,
    )
    expect(librarySync.syncForUser as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
    expect(librarySync.syncGlobal as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
    expect(librarySync.syncSpecificSource as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })

  it('does not store artist ignores for non-admin users', async () => {
    const { app, librarySyncStore } = makeSyncApp(undefined, undefined, { isAdmin: false })
    const res = await authedRequest(app, '/api/v1/library/overrides/bulk-ignore', json({ items }))

    expect(res.status).toBe(403)
    expect(librarySyncStore.bulkIgnoreArtists as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })

  it('rejects duplicate artist identities without storing them', async () => {
    const { app, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(
      app,
      '/api/v1/library/overrides/bulk-ignore',
      json({ items: [items[0], items[0]] }),
    )

    expect(res.status).toBe(400)
    expect(librarySyncStore.bulkIgnoreArtists as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })
})

describe('POST /api/v1/library/album-overrides/bulk-ignore', () => {
  const items = [
    { source: 'plex', sourceAlbumId: 'album-1' },
    { source: 'jellyfin', sourceAlbumId: 'album-2' },
  ]

  it('stores album ignores for admins without triggering sync', async () => {
    const { app, librarySync, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(
      app,
      '/api/v1/library/album-overrides/bulk-ignore',
      json({ items }),
    )

    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(librarySyncStore.bulkIgnoreAlbums as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(
      42,
      items,
    )
    expect(librarySync.syncForUser as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
    expect(librarySync.syncGlobal as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
    expect(librarySync.syncSpecificSource as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })

  it('does not store album ignores for non-admin users', async () => {
    const { app, librarySyncStore } = makeSyncApp(undefined, undefined, { isAdmin: false })
    const res = await authedRequest(
      app,
      '/api/v1/library/album-overrides/bulk-ignore',
      json({ items }),
    )

    expect(res.status).toBe(403)
    expect(librarySyncStore.bulkIgnoreAlbums as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })

  it('rejects oversized album requests without storing them', async () => {
    const { app, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(
      app,
      '/api/v1/library/album-overrides/bulk-ignore',
      json({
        items: Array.from({ length: 201 }, (_, index) => ({
          source: 'plex',
          sourceAlbumId: `album-${index}`,
        })),
      }),
    )

    expect(res.status).toBe(400)
    expect(librarySyncStore.bulkIgnoreAlbums as ReturnType<typeof vi.fn>).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/v1/library/overrides/:source/:sourceArtistId', () => {
  it('calls deleteOverride with correct args', async () => {
    const { app, librarySyncStore } = makeSyncApp()
    const res = await authedRequest(app, '/api/v1/library/overrides/plex/plex-123', {
      method: 'DELETE',
    })
    expect(res.status).toBe(204)
    expect(librarySyncStore.deleteOverride as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(
      42,
      'plex',
      'plex-123',
    )
  })
})

describe('POST /api/v1/library/reconcile', () => {
  it('fires syncForUser with force:true and returns 202', async () => {
    const { app, librarySync } = makeSyncApp()
    const res = await authedRequest(app, '/api/v1/library/reconcile', { method: 'POST' })
    expect(res.status).toBe(202)
    await Promise.resolve()
    expect(librarySync.syncForUser as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(42, {
      force: true,
    })
  })
})
