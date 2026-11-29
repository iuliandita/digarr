import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiscoveryModeRequest } from '@/core/discovery-modes/request'

const getUserConnections = vi.fn()
const resolveProviderToken = vi.fn()
const getReleaseGroups = vi.fn()
const searchArtist = vi.fn()
const lastfmGetTopArtists = vi.fn()
const listenbrainzGetTopArtists = vi.fn()
const spotifyGetTopArtists = vi.fn()

vi.mock('@/db', () => ({
  db: {},
}))

vi.mock('@/db/queries/users', () => ({
  getUserConnections,
}))

vi.mock('@/core/provider-auth', () => ({
  resolveProviderToken,
  ProviderAuthError: class extends Error {},
  providerLabel: () => 'Spotify',
}))

vi.mock('@/core/clients/musicbrainz', () => ({
  createMusicBrainzClient: vi.fn(() => ({
    getReleaseGroups,
    searchArtist,
  })),
}))

vi.mock('@/core/plugins/lastfm', () => ({
  createLastFmSource: vi.fn(() => ({
    getTopArtists: lastfmGetTopArtists,
  })),
}))

vi.mock('@/core/plugins/listenbrainz', () => ({
  createListenBrainzSource: vi.fn(() => ({
    getTopArtists: listenbrainzGetTopArtists,
  })),
}))

vi.mock('@/core/plugins/spotify', () => ({
  createSpotifySource: vi.fn(() => ({
    getTopArtists: spotifyGetTopArtists,
  })),
}))

describe('createReleaseRadarMode', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    // Pin the clock so the 30-day window covers both fixture release dates
    // regardless of when the test is actually run. Without this the test
    // becomes a date-boundary flake the moment wall time moves past the
    // oldest fixture date + windowDays.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-04-17T00:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(['89ad4ac3-39f7-470e-963a-56509c546377', '125ec42a-7229-4250-afc5-e057484327fe'])(
    'skips release groups for special-purpose artist %s',
    async (mbid) => {
      getUserConnections.mockResolvedValue({ lastfmUsername: 'user', lastfmApiKey: 'key' })
      resolveProviderToken.mockResolvedValue(null)
      lastfmGetTopArtists.mockResolvedValue([
        { name: 'Special artist', mbid, playCount: 10, source: 'lastfm' },
      ])
      const { createReleaseRadarMode } = await import('@/core/discovery-modes/modes/release-radar')
      const result = await createReleaseRadarMode().executor({
        modeId: 'release-radar',
        triggerType: 'manual',
        settingsMode: 'advanced',
        userId: 7,
        rawUserSettings: {},
        normalizedSettings: {},
        providerContext: { providerPath: ['lastfm'] },
        fallbackPolicy: 'allow-fallback',
      })
      expect(result.candidates).toEqual([])
      expect(getReleaseGroups).not.toHaveBeenCalled()
    },
  )
  it('emits recent release candidates from fallback listening sources', async () => {
    getUserConnections.mockResolvedValue({
      lastfmUsername: 'lfm-user',
      lastfmApiKey: 'lfm-key',
      listenbrainzUsername: null,
      listenbrainzToken: null,
    })
    resolveProviderToken.mockResolvedValue(null)
    lastfmGetTopArtists.mockResolvedValue([
      { name: 'Broadcast', mbid: 'artist-1', playCount: 120, source: 'lastfm' },
      { name: 'Stereolab', mbid: 'artist-2', playCount: 80, source: 'lastfm' },
    ])
    getReleaseGroups.mockImplementation(async (artistMbid: string) => {
      if (artistMbid === 'artist-1') {
        return [
          { id: 'rg-1', title: 'Spell Blanket', type: 'Album', firstReleaseDate: '2026-04-02' },
          {
            id: 'rg-old',
            title: 'Work and Non Work',
            type: 'Album',
            firstReleaseDate: '1997-01-01',
          },
        ]
      }

      return [
        {
          id: 'rg-2',
          title: 'Pulse of the Early Brain',
          type: 'Album',
          firstReleaseDate: '2026-03-20',
        },
      ]
    })

    const { createReleaseRadarMode } = await import('@/core/discovery-modes/modes/release-radar')
    const mode = createReleaseRadarMode()
    const request: DiscoveryModeRequest = {
      modeId: 'release-radar',
      triggerType: 'manual',
      settingsMode: 'advanced',
      userId: 7,
      rawUserSettings: { windowDays: 30 },
      normalizedSettings: { windowDays: 30 },
      providerContext: { providerPath: ['lastfm'] },
      fallbackPolicy: 'allow-fallback',
    }

    const result = await mode.executor(request)

    expect(lastfmGetTopArtists).toHaveBeenCalled()
    expect(result.candidates).toEqual([
      expect.objectContaining({
        candidateType: 'release',
        name: 'Spell Blanket',
        artistName: 'Broadcast',
        artistMbid: 'artist-1',
        releaseGroupMbid: 'rg-1',
        provenanceProvider: 'lastfm',
        fallbackUsed: true,
        freshnessDate: '2026-04-02',
      }),
      expect.objectContaining({
        candidateType: 'release',
        name: 'Pulse of the Early Brain',
        artistName: 'Stereolab',
        artistMbid: 'artist-2',
        releaseGroupMbid: 'rg-2',
        provenanceProvider: 'lastfm',
        fallbackUsed: true,
        freshnessDate: '2026-03-20',
      }),
    ])
  })

  it('resolves name-only Spotify seeds to MBIDs and skips unresolvable ones', async () => {
    getUserConnections.mockResolvedValue(null)
    resolveProviderToken.mockResolvedValue('spotify-token')
    spotifyGetTopArtists.mockResolvedValue([
      { name: 'Broadcast', playCount: 10, source: 'spotify' },
      { name: 'Nobody Known', playCount: 5, source: 'spotify' },
    ])
    searchArtist.mockImplementation(async (name: string) => ({
      artists: name === 'Broadcast' ? [{ id: 'artist-1', name: 'Broadcast' }] : [],
    }))
    getReleaseGroups.mockResolvedValue([
      { id: 'rg-1', title: 'Spell Blanket', type: 'Album', firstReleaseDate: '2026-04-02' },
    ])

    const { createReleaseRadarMode } = await import('@/core/discovery-modes/modes/release-radar')
    const result = await createReleaseRadarMode().executor({
      modeId: 'release-radar',
      triggerType: 'manual',
      settingsMode: 'advanced',
      userId: 7,
      rawUserSettings: { windowDays: 30 },
      normalizedSettings: { windowDays: 30 },
      providerContext: { providerPath: ['spotify'] },
      fallbackPolicy: 'allow-fallback',
    })

    expect(getReleaseGroups).toHaveBeenCalledTimes(1)
    expect(getReleaseGroups).toHaveBeenCalledWith('artist-1', undefined, { requireFresh: true })
    expect(result.candidates).toEqual([
      expect.objectContaining({
        artistName: 'Broadcast',
        artistMbid: 'artist-1',
        releaseGroupMbid: 'rg-1',
        provenanceProvider: 'spotify',
      }),
    ])
  })
})
