// @vitest-environment node

import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDependencies } from '@/server'

vi.mock('@/db/queries/users', () => ({
  getUserConnections: vi.fn(),
}))

vi.mock('@/core/clients/lastfm', () => ({
  createLastFmClient: vi.fn(),
}))

vi.mock('@/core/clients/listenbrainz', () => ({
  createListenBrainzClient: vi.fn(),
}))

vi.mock('@/core/clients/lidarr', () => ({
  createLidarrClient: vi.fn(),
}))

vi.mock('@/core/clients/emby', () => ({
  createEmbyClient: vi.fn(),
}))

vi.mock('@/core/clients/jellyfin', () => ({
  createJellyfinClient: vi.fn(),
}))

vi.mock('@/core/clients/plex', () => ({
  createPlexClient: vi.fn(),
}))

import { createEmbyClient } from '@/core/clients/emby'
import { createJellyfinClient } from '@/core/clients/jellyfin'
import { createLastFmClient } from '@/core/clients/lastfm'
import { createListenBrainzClient } from '@/core/clients/listenbrainz'
import { createPlexClient } from '@/core/clients/plex'
import { getUserConnections } from '@/db/queries/users'
import { listeningRoutes } from '@/server/routes/listening'

const USER_ID = 42

const mockGetUserConnections = getUserConnections as typeof getUserConnections & {
  mockResolvedValue: (value: Awaited<ReturnType<typeof getUserConnections>>) => void
}
const mockCreateLastFmClient = createLastFmClient as typeof createLastFmClient & {
  mockReturnValue: (value: ReturnType<typeof createLastFmClient>) => void
}
const mockCreateListenBrainzClient = createListenBrainzClient as typeof createListenBrainzClient & {
  mockReturnValue: (value: ReturnType<typeof createListenBrainzClient>) => void
}
const mockCreateEmbyClient = createEmbyClient as typeof createEmbyClient & {
  mockReturnValue: (value: ReturnType<typeof createEmbyClient>) => void
}
const mockCreateJellyfinClient = createJellyfinClient as typeof createJellyfinClient & {
  mockReturnValue: (value: ReturnType<typeof createJellyfinClient>) => void
}
const mockCreatePlexClient = createPlexClient as typeof createPlexClient & {
  mockReturnValue: (value: ReturnType<typeof createPlexClient>) => void
}

function emptyConnections() {
  return {
    listenbrainzUsername: null,
    listenbrainzToken: null,
    lastfmUsername: null,
    lastfmApiKey: null,
    plexUrl: null,
    plexToken: null,
    plexSectionId: null,
    plexAccountId: null,
    plexAccountName: null,
    plexMachineIdentifier: null,
    jellyfinUrl: null,
    jellyfinApiKey: null,
    jellyfinUserId: null,
    jellyfinLibraryId: null,
    embyUrl: null,
    embyApiKey: null,
    embyUserId: null,
    embyLibraryId: null,
    discogsToken: null,
    discogsUsername: null,
    subsonicUrl: null,
    subsonicUsername: null,
    subsonicPassword: null,
    musicAssistantUrl: null,
    musicAssistantToken: null,
  }
}

function makeDeps(
  overrides: Partial<Pick<AppDependencies, 'db' | 'getSettings'>> = {},
): AppDependencies {
  return {
    db: {} as AppDependencies['db'],
    storeDb: {} as AppDependencies['storeDb'],
    orchestrator: {} as AppDependencies['orchestrator'],
    scheduler: {} as AppDependencies['scheduler'],
    providerRegistry: {} as AppDependencies['providerRegistry'],
    isSetupComplete: vi.fn(async () => true),
    getSettings: vi.fn(
      async () =>
        ({
          id: 1,
          setupComplete: true,
          lidarrUrl: null,
          lidarrApiKey: null,
          skipTlsVerify: false,
          listenbrainzUsername: 'global-lb',
          listenbrainzToken: 'global-lb-token',
          lastfmUsername: 'global-lastfm',
          lastfmApiKey: 'global-lastfm-key',
        }) as Awaited<ReturnType<AppDependencies['getSettings']>>,
    ),
    updateSettings: vi.fn(async () => {}),
    completeSetup: vi.fn(async () => ({})),
    getLastBatch: vi.fn(async () => null),
    listRecommendations: vi.fn(async () => ({ items: [], total: 0 })),
    listRecommendationsForExport: vi.fn(async () => []),
    getRecommendation: vi.fn(async () => null),
    updateRecommendationStatus: vi.fn(async () => {}),
    rejectRecommendation: vi.fn(async () => ({ artistId: 1, blockCreated: false })),
    listArtistBlocks: vi.fn(async () => ({ items: [], nextCursor: null })),
    removeArtistBlock: vi.fn(async () => true),
    addArtistBlock: vi.fn(async () => {}),
    listAlbumBlocks: vi.fn(async () => []),
    removeAlbumBlock: vi.fn(async () => {}),
    bulkUpdateStatus: vi.fn(async () => {}),
    bulkRejectRecommendations: vi.fn(async () => ({ rejected: 0, blocksCreated: 0 })),
    filterOwnedIds: vi.fn(async () => []),
    listBatches: vi.fn(async () => []),
    getBatch: vi.fn(async () => null),
    getArtistById: vi.fn(async () => null),
    restartScheduler: vi.fn(),
    restartPlaylistScheduler: vi.fn(async () => {}),
    createUser: vi.fn(async () => ({
      id: 1,
      username: 'user',
      isAdmin: false,
    })) as unknown as AppDependencies['createUser'],
    getUserByUsername: vi.fn(async () => null),
    getUserById: vi.fn(async () => null),
    getUserCount: vi.fn(async () => 1),
    updateUserPreferredLocale: vi.fn(async () => {}),
    getOidcService: vi.fn(async () => null),
    getUserByOidcIdentity: vi.fn(async () => null),
    getUserByEmail: vi.fn(async () => null),
    updateUser: vi.fn(async () => {}),
    listUsers: vi.fn(async () => []),
    deleteUser: vi.fn(async () => {}),
    genreService: {} as AppDependencies['genreService'],
    libraryHealth: {} as AppDependencies['libraryHealth'],
    librarySync: {} as AppDependencies['librarySync'],
    librarySyncStore: {} as AppDependencies['librarySyncStore'],
    subscriptionQueries: {} as AppDependencies['subscriptionQueries'],
    runSubscription: vi.fn(async () => {}),
    targetQueries: {} as AppDependencies['targetQueries'],
    testTargetConnection: vi.fn(async () => ({ success: true, message: 'ok' })),
    getEnabledTargetsForUser: vi.fn(async () => []),
    getFeedbackHistory: vi.fn(async () => new Map()),
    dashboardQueries: {
      getTopGenresForUser: vi.fn(async () => []),
      getLatestGenreCoverage: vi.fn(async () => null),
      getRecentActivity: vi.fn(async () => []),
    },
    jobRecorder: {} as AppDependencies['jobRecorder'],
    jobQueries: {} as AppDependencies['jobQueries'],
    ...overrides,
  }
}

function createTestApp(deps: AppDependencies, userId = USER_ID) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.set('userId' as never, userId as never)
    await next()
  })
  app.route('/', listeningRoutes(deps))
  return app
}

describe('GET /api/v1/listening/top-artists', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('prefers ListenBrainz over Last.fm when both are connected', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      listenbrainzUsername: 'user-lb',
      listenbrainzToken: 'user-lb-token',
      lastfmUsername: 'user-lastfm',
      lastfmApiKey: 'user-lastfm-key',
    })
    const getTopArtistsPaged = vi.fn(async () => ({
      artists: [{ name: 'Dead Can Dance', playCount: 42, mbid: 'mbid-1', source: 'listenbrainz' }],
      totalCount: 17,
    }))
    mockCreateListenBrainzClient.mockReturnValue({
      getTopArtistsPaged,
    } as unknown as ReturnType<typeof createListenBrainzClient>)

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/top-artists?range=this_week&limit=5&offset=0')

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      tracks: [
        {
          artist: 'Dead Can Dance',
          track: '42 plays this week',
          source: 'listenbrainz',
          mbid: 'mbid-1',
        },
      ],
      total: 17,
      offset: 0,
      limit: 5,
      source: 'listenbrainz',
      status: 'ok',
    })
    expect(getTopArtistsPaged).toHaveBeenCalledWith('this_week', { offset: 0, count: 5 })
    expect(createLastFmClient).not.toHaveBeenCalled()
  })

  it('falls back to Last.fm with mapped period when ListenBrainz is unavailable', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      lastfmUsername: 'user-lastfm',
      lastfmApiKey: 'user-lastfm-key',
      listenbrainzUsername: 'user-lb',
      listenbrainzToken: 'user-lb-token',
    })
    mockCreateListenBrainzClient.mockReturnValue({
      getTopArtistsPaged: vi.fn().mockRejectedValue(new Error('private upstream detail')),
    } as unknown as ReturnType<typeof createListenBrainzClient>)
    const getTopArtistsPaged = vi.fn(async () => ({
      artists: [{ name: 'Low', playCount: 12, mbid: 'mbid-2', source: 'lastfm' }],
      totalCount: 3,
    }))
    mockCreateLastFmClient.mockReturnValue({
      getTopArtistsPaged,
    } as unknown as ReturnType<typeof createLastFmClient>)

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/top-artists?range=this_month&limit=5&offset=0')

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.source).toBe('lastfm')
    expect(body.status).toBe('ok')
    expect(body.tracks).toEqual([
      {
        artist: 'Low',
        track: '12 plays this month',
        source: 'lastfm',
        mbid: 'mbid-2',
      },
    ])
    expect(body.total).toBe(3)
    expect(getTopArtistsPaged).toHaveBeenCalledWith('1month', { page: 1, limit: 5 })
  })

  it('maps back-compat range "month" to "this_month"', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      listenbrainzUsername: 'user-lb',
      listenbrainzToken: 'user-lb-token',
    })
    const getTopArtistsPaged = vi.fn(async () => ({ artists: [], totalCount: 0 }))
    mockCreateListenBrainzClient.mockReturnValue({
      getTopArtistsPaged,
    } as unknown as ReturnType<typeof createListenBrainzClient>)

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/top-artists?range=month')
    expect(await res.json()).toMatchObject({ status: 'empty', source: 'listenbrainz' })

    expect(getTopArtistsPaged).toHaveBeenCalledWith('this_month', expect.any(Object))
  })

  it('returns empty tracks with null source when no connections are configured', async () => {
    mockGetUserConnections.mockResolvedValue(emptyConnections())

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/top-artists')

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      tracks: [],
      total: 0,
      offset: 0,
      limit: 5,
      source: null,
      status: 'not_configured',
    })
  })

  it.each([
    { offset: 0, limit: 5, count: 13, pages: [1] },
    { offset: 0, limit: 5, count: 0, pages: [1] },
    { offset: 1, limit: 5, count: 13, pages: [1, 2] },
    { offset: 4, limit: 5, count: 13, pages: [1, 2] },
    { offset: 5, limit: 5, count: 13, pages: [2] },
    { offset: 6, limit: 5, count: 13, pages: [2, 3] },
    { offset: 9, limit: 5, count: 13, pages: [2, 3] },
    { offset: 10, limit: 5, count: 13, pages: [3] },
    { offset: 6, limit: 5, count: 10, pages: [2] },
    { offset: 11, limit: 5, count: 13, pages: [3] },
    { offset: 14, limit: 5, count: 13, pages: [3] },
    { offset: 15, limit: 5, count: 13, pages: [4] },
    { offset: 1, limit: 1, count: 13, pages: [2] },
    { offset: 49, limit: 50, count: 100, pages: [1, 2] },
    { offset: 9999, limit: 50, count: 10060, pages: [200, 201] },
    { offset: 10000, limit: 50, count: 10060, pages: [201] },
    { offset: 10000, limit: 1, count: 10060, pages: [10001] },
  ])(
    'returns the exact Last.fm window for $offset/$limit with $count artists',
    async ({ offset, limit, count, pages }) => {
      mockGetUserConnections.mockResolvedValue({
        ...emptyConnections(),
        lastfmUsername: 'user-lastfm',
        lastfmApiKey: 'user-lastfm-key',
      })
      const artists = Array.from({ length: count }, (_, index) => ({
        name: `Artist ${index}`,
        playCount: count - index,
        mbid: `mbid-${index}`,
      }))
      const getTopArtistsPaged = vi.fn(
        async (_period: string, options: { page: number; limit: number }) => ({
          artists: artists.slice((options.page - 1) * options.limit, options.page * options.limit),
          totalCount: count,
        }),
      )
      mockCreateLastFmClient.mockReturnValue({
        getTopArtistsPaged,
      } as unknown as ReturnType<typeof createLastFmClient>)

      const res = await createTestApp(makeDeps()).request(
        `/api/v1/listening/top-artists?range=this_year&limit=${limit}&offset=${offset}`,
      )
      const expectedArtists = artists.slice(offset, offset + limit)
      expect(res.status).toBe(200)
      await expect(res.json()).resolves.toEqual({
        tracks: expectedArtists.map((artist) => ({
          artist: artist.name,
          track: `${artist.playCount} plays this year`,
          source: 'lastfm',
          mbid: artist.mbid,
        })),
        total: count,
        offset,
        limit,
        source: 'lastfm',
        status: expectedArtists.length ? 'ok' : 'empty',
      })
      expect(getTopArtistsPaged.mock.calls).toEqual(
        pages.map((page) => ['12month', { page, limit }]),
      )
    },
  )

  it('keeps nonempty Last.fm pages with zero total and preserves the first total', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      lastfmUsername: 'user-lastfm',
      lastfmApiKey: 'user-lastfm-key',
    })
    const getTopArtistsPaged = vi
      .fn()
      .mockResolvedValueOnce({
        artists: Array.from({ length: 5 }, (_, index) => ({
          name: `Artist ${index}`,
          playCount: 1,
        })),
        totalCount: 0,
      })
      .mockResolvedValueOnce({ artists: [{ name: 'Artist 5', playCount: 1 }], totalCount: 99 })
    mockCreateLastFmClient.mockReturnValue({
      getTopArtistsPaged,
    } as unknown as ReturnType<typeof createLastFmClient>)

    const res = await createTestApp(makeDeps()).request(
      '/api/v1/listening/top-artists?limit=5&offset=1',
    )
    expect(await res.json()).toEqual({
      tracks: Array.from({ length: 5 }, (_, index) => ({
        artist: `Artist ${index + 1}`,
        track: '1 plays this month',
        source: 'lastfm',
      })),
      total: 0,
      offset: 1,
      limit: 5,
      source: 'lastfm',
      status: 'ok',
    })
    expect(getTopArtistsPaged.mock.calls).toEqual([
      ['1month', { page: 1, limit: 5 }],
      ['1month', { page: 2, limit: 5 }],
    ])
  })

  it.each([
    { failedPage: 1, plex: false },
    { failedPage: 2, plex: false },
    { failedPage: 1, plex: true },
    { failedPage: 2, plex: true },
  ])(
    'handles Last.fm page $failedPage failure with Plex=$plex without partial success',
    async ({ failedPage, plex }) => {
      mockGetUserConnections.mockResolvedValue({
        ...emptyConnections(),
        lastfmUsername: 'user-lastfm',
        lastfmApiKey: 'user-lastfm-key',
        ...(plex
          ? {
              plexUrl: 'http://plex',
              plexToken: 'token',
              plexSectionId: '1',
              plexAccountId: 7,
              plexMachineIdentifier: 'machine',
            }
          : {}),
      })
      const getTopArtistsPaged = vi.fn(
        async (_period: string, { page }: { page: number; limit: number }) => {
          if (page === failedPage) throw new Error('private upstream detail')
          return {
            artists: Array.from({ length: 5 }, (_, index) => ({
              name: `Artist ${index}`,
              playCount: 1,
            })),
            totalCount: 20,
          }
        },
      )
      mockCreateLastFmClient.mockReturnValue({
        getTopArtistsPaged,
      } as unknown as ReturnType<typeof createLastFmClient>)
      const getPlexTopArtistsPaged = vi.fn(async () => ({
        artists: [{ name: 'Portishead', viewCount: 9, ratingKey: '101', genres: [] }],
        totalCount: 1,
      }))
      mockCreatePlexClient.mockReturnValue({
        getTopArtistsPaged: getPlexTopArtistsPaged,
      } as unknown as ReturnType<typeof createPlexClient>)

      const res = await createTestApp(makeDeps()).request(
        '/api/v1/listening/top-artists?limit=5&offset=1',
      )
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        tracks: plex ? [{ artist: 'Portishead', track: '9 plays this month', source: 'plex' }] : [],
        total: plex ? 1 : 0,
        offset: 1,
        limit: 5,
        source: plex ? 'plex' : null,
        status: plex ? 'ok' : 'error',
      })
      expect(getTopArtistsPaged).toHaveBeenCalledTimes(failedPage)
      expect(getPlexTopArtistsPaged).toHaveBeenCalledTimes(plex ? 1 : 0)
      if (plex) {
        expect(getPlexTopArtistsPaged).toHaveBeenCalledWith(
          expect.objectContaining({ offset: 1, limit: 5 }),
        )
      }
    },
  )

  it('falls back to the verified Plex listener account', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      plexUrl: 'http://plex:32400',
      plexToken: 'plex-token',
      plexSectionId: '1',
      plexAccountId: 7,
      plexAccountName: 'Listener',
      plexMachineIdentifier: 'machine-1',
    })
    const getTopArtistsPaged = vi.fn(async () => ({
      artists: [{ name: 'Portishead', viewCount: 9, ratingKey: '101', genres: [] }],
      totalCount: 1,
    }))
    mockCreatePlexClient.mockReturnValue({
      getTopArtistsPaged,
    } as unknown as ReturnType<typeof createPlexClient>)

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/top-artists?range=this_month')

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.source).toBe('plex')
    expect(body.tracks[0]).toMatchObject({
      artist: 'Portishead',
      track: '9 plays this month',
      source: 'plex',
    })
    expect(mockCreatePlexClient).toHaveBeenCalledWith('http://plex:32400', 'plex-token', {
      sectionId: '1',
      accountId: 7,
      machineIdentifier: 'machine-1',
    })
    expect(getTopArtistsPaged).toHaveBeenCalledWith(
      expect.objectContaining({ offset: 0, limit: 5, since: expect.any(Number) }),
    )
  })
})

describe('GET /api/v1/listening/recent-tracks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns hasSource=false when no scrobble source is connected', async () => {
    mockGetUserConnections.mockResolvedValue(emptyConnections())

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/recent-tracks')

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      tracks: [],
      hasSource: false,
      source: null,
      status: 'not_configured',
    })
  })

  it('does not treat a legacy Plex connection without an account binding as a history source', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      plexUrl: 'http://plex:32400',
      plexToken: 'plex-token',
      plexSectionId: '1',
    })

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/recent-tracks')

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      tracks: [],
      hasSource: false,
      source: null,
      status: 'not_configured',
    })
    expect(mockCreatePlexClient).not.toHaveBeenCalled()
  })

  it('uses Last.fm first when connected and includes now-playing flag', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      listenbrainzUsername: 'user-lb',
      listenbrainzToken: 'user-lb-token',
      lastfmUsername: 'user-lastfm',
      lastfmApiKey: 'user-lastfm-key',
    })
    mockCreateLastFmClient.mockReturnValue({
      getRecentTracks: vi.fn(async () => [
        {
          artist: { '#text': 'Mogwai' },
          name: 'Auto Rock',
          '@attr': { nowplaying: 'true' },
        },
        {
          artist: { '#text': 'Low' },
          name: 'Sunflower',
          date: { uts: '1700000000', '#text': 'now' },
        },
      ]),
    } as unknown as ReturnType<typeof createLastFmClient>)

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/recent-tracks?limit=2')

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.source).toBe('lastfm')
    expect(body.hasSource).toBe(true)
    expect(body.tracks).toHaveLength(2)
    expect(body.tracks[0].nowPlaying).toBe(true)
    expect(body.tracks[1].playedAt).toBe(new Date(1700000000 * 1000).toISOString())
    expect(createListenBrainzClient).not.toHaveBeenCalled()
  })

  it('falls back to ListenBrainz listens when Last.fm is absent', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      listenbrainzUsername: 'user-lb',
      listenbrainzToken: 'user-lb-token',
    })
    mockCreateListenBrainzClient.mockReturnValue({
      getListens: vi.fn(async () => [
        {
          artist: 'Godspeed You! Black Emperor',
          track: 'Storm',
          listenedAt: 1700000000,
          artistMbid: 'mbid-3',
        },
      ]),
    } as unknown as ReturnType<typeof createListenBrainzClient>)

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/recent-tracks?limit=1')

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.source).toBe('listenbrainz')
    expect(body.status).toBe('ok')
    expect(body.tracks[0].artist).toBe('Godspeed You! Black Emperor')
    expect(body.tracks[0].mbid).toBe('mbid-3')
  })

  it('falls back to Jellyfin when LF and LB are not configured', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      jellyfinUrl: 'https://jf',
      jellyfinApiKey: 'jf-key',
      jellyfinUserId: 'jf-user',
      jellyfinLibraryId: 'lib-music-2',
    })
    mockCreateJellyfinClient.mockReturnValue({
      getRecentlyPlayed: vi.fn(async () => [
        {
          artistName: 'Cocteau Twins',
          trackName: 'Lorelei',
          datePlayed: '2026-04-19T12:00:00Z',
        },
      ]),
    } as unknown as ReturnType<typeof createJellyfinClient>)

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/recent-tracks?limit=1')

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.source).toBe('jellyfin')
    expect(body.tracks[0].artist).toBe('Cocteau Twins')
    expect(mockCreateJellyfinClient).toHaveBeenCalledWith('https://jf', 'jf-key', 'jf-user', {
      skipTlsVerify: false,
      libraryId: 'lib-music-2',
    })
  })

  it('falls back to Emby when only Emby is configured', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      embyUrl: 'https://emby',
      embyApiKey: 'emby-key',
      embyUserId: 'emby-user',
      embyLibraryId: 'lib-music',
    })
    mockCreateEmbyClient.mockReturnValue({
      getRecentlyPlayed: vi.fn(async () => [{ artistName: 'Swans', trackName: 'The Seer' }]),
    } as unknown as ReturnType<typeof createEmbyClient>)

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/recent-tracks?limit=1')

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.source).toBe('emby')
    expect(body.tracks[0].artist).toBe('Swans')
    expect(mockCreateEmbyClient).toHaveBeenCalledWith('https://emby', 'emby-key', 'emby-user', {
      skipTlsVerify: false,
      libraryId: 'lib-music',
    })
  })

  it('uses Plex history only when the listener binding is complete', async () => {
    mockGetUserConnections.mockResolvedValue({
      ...emptyConnections(),
      plexUrl: 'http://plex:32400',
      plexToken: 'plex-token',
      plexSectionId: '1',
      plexAccountId: 7,
      plexAccountName: 'Listener',
      plexMachineIdentifier: 'machine-1',
    })
    mockCreatePlexClient.mockReturnValue({
      getRecentlyPlayed: vi.fn(async () => [
        {
          artistName: 'Low',
          trackName: 'Sunflower',
          viewedAt: 1710000000000,
          artistRatingKey: '101',
        },
      ]),
    } as unknown as ReturnType<typeof createPlexClient>)

    const app = createTestApp(makeDeps())
    const res = await app.request('/api/v1/listening/recent-tracks?limit=1')

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      hasSource: true,
      source: 'plex',
      tracks: [{ artist: 'Low', track: 'Sunflower', source: 'plex' }],
    })
  })
})

describe('listening history outcomes', () => {
  it.each(['top-artists', 'recent-tracks'])(
    'reports all failed attempts for %s without upstream details',
    async (path) => {
      mockGetUserConnections.mockResolvedValue({
        ...emptyConnections(),
        lastfmUsername: 'user',
        lastfmApiKey: 'key',
      })
      const fail = vi.fn().mockRejectedValue(new Error('private upstream detail'))
      mockCreateLastFmClient.mockReturnValue({
        getTopArtistsPaged: fail,
        getRecentTracks: fail,
      } as unknown as ReturnType<typeof createLastFmClient>)
      const res = await createTestApp(makeDeps()).request(`/api/v1/listening/${path}`)
      const body = await res.json()
      expect(body).toMatchObject({ tracks: [], source: null, status: 'error' })
      expect(JSON.stringify(body)).not.toContain('private upstream detail')
    },
  )
  it.each(['top-artists', 'recent-tracks'])(
    'reports successful empty Plex history for %s',
    async (path) => {
      mockGetUserConnections.mockResolvedValue({
        ...emptyConnections(),
        plexUrl: 'http://plex',
        plexToken: 'token',
        plexSectionId: '1',
        plexAccountId: 7,
        plexMachineIdentifier: 'machine',
      })
      mockCreatePlexClient.mockReturnValue({
        getTopArtistsPaged: vi.fn().mockResolvedValue({ artists: [], totalCount: 0 }),
        getRecentlyPlayed: vi.fn().mockResolvedValue([]),
      } as unknown as ReturnType<typeof createPlexClient>)
      const res = await createTestApp(makeDeps()).request(`/api/v1/listening/${path}`)
      expect(await res.json()).toMatchObject({ tracks: [], source: 'plex', status: 'empty' })
    },
  )
})
