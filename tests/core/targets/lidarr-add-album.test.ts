// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { HttpError } from '@/core/clients/http'

vi.mock('@/core/clients/lidarr', () => ({
  createLidarrClient: vi.fn(),
}))

const { createLidarrClient } = await import('@/core/clients/lidarr')
const { createLidarrTarget } = await import('@/core/targets/lidarr')
const { targetAction } = await import('@/core/targets/lidarr-retry')

function profile(id: number, name: string, primary: string[], secondary: string[]) {
  const items = (all: string[], allowed: string[]) =>
    all.map((type) => ({ albumType: { name: type }, allowed: allowed.includes(type) }))
  return {
    id,
    name,
    primaryAlbumTypes: items(['Album', 'EP', 'Single'], primary),
    secondaryAlbumTypes: items(['Studio', 'Compilation', 'Live'], secondary),
    releaseStatuses: [{ releaseStatus: { name: 'Official' }, allowed: true }],
  }
}

const PROFILES = [
  profile(1, 'Standard', ['Album', 'EP'], ['Studio', 'Compilation', 'Live']),
  profile(5, 'StudioAlbumOnly', ['Album'], ['Studio']),
]

function mockLidarrClient() {
  const client = {
    getArtists: vi.fn().mockResolvedValue([]),
    findArtistByMbid: vi.fn().mockResolvedValue(null),
    addArtist: vi.fn().mockResolvedValue({ id: 42, artistName: 'Artist' }),
    getAlbums: vi.fn().mockResolvedValue([]),
    setAlbumsMonitored: vi.fn().mockResolvedValue([]),
    triggerCommand: vi.fn().mockResolvedValue({}),
    testConnection: vi.fn().mockResolvedValue({ success: true, message: 'ok' }),
    getRootFolders: vi.fn().mockResolvedValue([{ id: 1, path: '/music' }]),
    getMetadataProfiles: vi.fn().mockResolvedValue(PROFILES),
    lookupAlbum: vi.fn().mockResolvedValue(null),
  }
  vi.mocked(createLidarrClient).mockReturnValue(client as never)
  return client
}

describe('createLidarrTarget().addAlbum', () => {
  it.each([true, false])(
    'applies tags only to a newly added artist (existing=%s)',
    async (existing) => {
      const client = mockLidarrClient()
      client.findArtistByMbid.mockResolvedValue(existing ? { id: 42 } : null)
      client.getAlbums.mockResolvedValue([{ id: 7, foreignAlbumId: 'rg-1' }])
      const target = createLidarrTarget(1, { url: 'http://lidarr', apiKey: 'k', tags: [3] })
      await target.addAlbum?.({ artistMbid: 'a1', artistName: 'Artist', releaseGroupMbid: 'rg-1' })
      if (existing) expect(client.addArtist).not.toHaveBeenCalled()
      else
        expect(client.addArtist).toHaveBeenCalledWith(
          'a1',
          'Artist',
          undefined,
          undefined,
          undefined,
          { monitorOption: 'none', tags: [3] },
        )
    },
  )

  it('passes the target monitorNewItems to the unmonitored artist it adds', async () => {
    const client = mockLidarrClient()
    client.getAlbums.mockResolvedValue([{ id: 7, foreignAlbumId: 'rg-1' }])
    const target = createLidarrTarget(1, {
      url: 'http://lidarr',
      apiKey: 'k',
      monitorNewItems: 'none',
    })
    await target.addAlbum?.({ artistMbid: 'a1', artistName: 'Artist', releaseGroupMbid: 'rg-1' })
    expect(client.addArtist).toHaveBeenCalledWith('a1', 'Artist', undefined, undefined, undefined, {
      monitorOption: 'none',
      monitorNewItems: 'none',
    })
  })

  it('monitors the album without searching when searchOnAdd is false (#1249)', async () => {
    const client = mockLidarrClient()
    client.getAlbums.mockResolvedValue([{ id: 7, foreignAlbumId: 'rg-1' }])
    const target = createLidarrTarget(1, { url: 'http://lidarr', apiKey: 'k', searchOnAdd: false })
    const result = await target.addAlbum?.({
      artistMbid: 'a1',
      artistName: 'Artist',
      releaseGroupMbid: 'rg-1',
    })
    expect(result?.success).toBe(true)
    expect(client.setAlbumsMonitored).toHaveBeenCalledWith([7], true)
    expect(client.triggerCommand).not.toHaveBeenCalled()
  })

  it('capabilities includes addAlbum', () => {
    mockLidarrClient()
    const target = createLidarrTarget(1, { url: 'http://lidarr:8686', apiKey: 'abc' })
    expect(target.capabilities).toContain('addAlbum')
  })

  it('adds absent artist unmonitored, monitors only the target album and searches it', async () => {
    const client = mockLidarrClient()
    client.findArtistByMbid.mockResolvedValue(null)
    client.addArtist.mockResolvedValue({ id: 42 })
    client.getAlbums.mockResolvedValue([
      { id: 7, foreignAlbumId: 'rg-1', monitored: false, title: 'One' },
    ])

    const target = createLidarrTarget(1, {
      url: 'http://lidarr:8686',
      apiKey: 'abc',
    })

    const result = await target.addAlbum?.(
      { artistMbid: 'a1', artistName: 'Artist', releaseGroupMbid: 'rg-1' },
      { qualityProfileId: 1, metadataProfileId: 1, rootFolderId: 1 },
    )

    expect(result?.success).toBe(true)
    expect(result?.targetType).toBe('lidarr')
    expect(result?.targetId).toBe(1)
    expect(result?.externalId).toBe(7)

    expect(client.addArtist).toHaveBeenCalledWith('a1', 'Artist', 1, 1, 1, {
      monitorOption: 'none',
    })
    expect(client.getAlbums).toHaveBeenCalledWith(42)
    expect(client.setAlbumsMonitored).toHaveBeenCalledWith([7], true)
    expect(client.triggerCommand).toHaveBeenCalledWith('AlbumSearch', { albumIds: [7] })
  })

  it('reuses already-tracked artist without re-adding (gap-fill safe)', async () => {
    const client = mockLidarrClient()
    client.findArtistByMbid.mockResolvedValue({ id: 99, foreignArtistId: 'a1' })
    client.getAlbums.mockResolvedValue([
      { id: 7, foreignAlbumId: 'rg-1', monitored: false, title: 'One' },
    ])

    const target = createLidarrTarget(1, {
      url: 'http://lidarr:8686',
      apiKey: 'abc',
    })

    const result = await target.addAlbum?.(
      { artistMbid: 'a1', artistName: 'Artist', releaseGroupMbid: 'rg-1' },
      { qualityProfileId: 1, metadataProfileId: 1, rootFolderId: 1 },
    )

    expect(result?.success).toBe(true)
    expect(client.addArtist).not.toHaveBeenCalled()
    expect(client.getAlbums).toHaveBeenCalledWith(99)
    expect(client.setAlbumsMonitored).toHaveBeenCalledWith([7], true)
    expect(client.triggerCommand).toHaveBeenCalledWith('AlbumSearch', { albumIds: [7] })
  })

  it('returns failure when the album is not found in Lidarr', async () => {
    const client = mockLidarrClient()
    client.findArtistByMbid.mockResolvedValue({ id: 99, foreignArtistId: 'a1' })
    client.getAlbums.mockResolvedValue([])

    const target = createLidarrTarget(1, {
      url: 'http://lidarr:8686',
      apiKey: 'abc',
    })

    const result = await target.addAlbum?.(
      { artistMbid: 'a1', artistName: 'Artist', releaseGroupMbid: 'rg-1' },
      { qualityProfileId: 1, metadataProfileId: 1, rootFolderId: 1 },
    )

    expect(result?.success).toBe(false)
    expect(result?.error).toBe('album not found in Lidarr')
    if (!result) throw new Error('missing target result')
    expect(targetAction(target, result, {}).status).toBe('failed')
    expect(client.setAlbumsMonitored).not.toHaveBeenCalled()
    expect(client.triggerCommand).not.toHaveBeenCalled()
  })

  it('explains an absent album that the artist metadata profile filters out', async () => {
    const client = mockLidarrClient()
    client.findArtistByMbid.mockResolvedValue({
      id: 99,
      foreignArtistId: 'a1',
      metadataProfileId: 5,
    })
    client.lookupAlbum.mockResolvedValue({
      foreignAlbumId: 'rg-1',
      albumType: 'Album',
      secondaryTypes: ['Compilation'],
      releases: [{ status: 'Official' }],
    })
    const target = createLidarrTarget(1, { url: 'http://lidarr:8686', apiKey: 'abc' })

    const result = await target.addAlbum?.({
      artistMbid: 'a1',
      artistName: 'Artist',
      releaseGroupMbid: 'rg-1',
    })

    expect(result?.error).toBe(
      'Compilation releases aren\'t allowed by the Lidarr metadata profile "StudioAlbumOnly" - allow that in Lidarr or pick a different metadata profile for this artist',
    )
    if (!result) throw new Error('missing target result')
    expect(targetAction(target, result, {}).status).toBe('failed')
  })

  it.each([
    [new HttpError(503, 'Service temporarily unavailable', '/api/v1/album/lookup'), 'waiting'],
    [new HttpError(400, 'Bad term', '/api/v1/album/lookup'), 'failed'],
  ])('treats an absent album whose lookup fails with %s as %s', async (error, status) => {
    const client = mockLidarrClient()
    client.findArtistByMbid.mockResolvedValue({ id: 99, foreignArtistId: 'a1' })
    client.getAlbums.mockResolvedValue([])
    client.lookupAlbum.mockRejectedValue(error)
    const target = createLidarrTarget(1, { url: 'http://lidarr:8686', apiKey: 'abc' })

    const result = await target.addAlbum?.({
      artistMbid: 'a1',
      artistName: 'Artist',
      releaseGroupMbid: 'rg-1',
    })

    if (!result) throw new Error('missing target result')
    expect(targetAction(target, result, {}).status).toBe(status)
    expect(result.error).toContain(status === 'waiting' ? '503' : 'album not found in Lidarr')
  })

  it('defers an absent album only when the artist was added in this attempt', async () => {
    vi.useFakeTimers()
    try {
      const client = mockLidarrClient()
      client.findArtistByMbid.mockResolvedValue(null)
      client.addArtist.mockResolvedValue({ id: 42, metadataProfileId: 5 })
      // The profile allows the type, so the refresh explanation stands.
      client.lookupAlbum.mockResolvedValue({
        foreignAlbumId: 'rg-missing',
        albumType: 'Album',
        secondaryTypes: [],
        releases: [{ status: 'Official' }],
      })
      // Lidarr has the artist but never surfaces this release group
      client.getAlbums.mockResolvedValue([
        { id: 7, foreignAlbumId: 'some-other-rg', monitored: false, title: 'Other' },
      ])

      const target = createLidarrTarget(1, {
        url: 'http://lidarr:8686',
        apiKey: 'abc',
      })

      const pending = target.addAlbum?.(
        { artistMbid: 'a1', artistName: 'Artist', releaseGroupMbid: 'rg-missing' },
        { qualityProfileId: 1, metadataProfileId: 1, rootFolderId: 1 },
      )
      await vi.runAllTimersAsync()
      const result = await pending

      expect(result?.success).toBe(false)
      expect(result?.error).toBe(
        'album not found in Lidarr after adding artist (metadata may still be refreshing)',
      )
      if (!result) throw new Error('missing target result')
      expect(targetAction(target, result, {}).status).toBe('waiting')
      expect(client.setAlbumsMonitored).not.toHaveBeenCalled()
      expect(client.triggerCommand).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // Regression: Lidarr populates a just-added artist's album list
  // asynchronously; addAlbum must poll like addArtist does instead of failing
  // on the first empty getAlbums response.
  it('polls until the album appears after adding a new artist', async () => {
    vi.useFakeTimers()
    try {
      const client = mockLidarrClient()
      client.findArtistByMbid.mockResolvedValue(null)
      client.addArtist.mockResolvedValue({ id: 42 })
      client.getAlbums
        .mockResolvedValueOnce([])
        .mockResolvedValue([{ id: 7, foreignAlbumId: 'rg-1', monitored: false, title: 'One' }])

      const target = createLidarrTarget(1, {
        url: 'http://lidarr:8686',
        apiKey: 'abc',
      })

      const pending = target.addAlbum?.(
        { artistMbid: 'a1', artistName: 'Artist', releaseGroupMbid: 'rg-1' },
        { qualityProfileId: 1, metadataProfileId: 1, rootFolderId: 1 },
      )
      await vi.runAllTimersAsync()
      const result = await pending

      expect(result?.success).toBe(true)
      expect(result?.externalId).toBe(7)
      expect(client.getAlbums).toHaveBeenCalledTimes(2)
      expect(client.setAlbumsMonitored).toHaveBeenCalledWith([7], true)
      expect(client.triggerCommand).toHaveBeenCalledWith('AlbumSearch', { albumIds: [7] })
    } finally {
      vi.useRealTimers()
    }
  })

  // Issue #589: this path used to fetch the entire artist list to find one
  // MBID, which times out on large libraries and blocks approved adds.
  it('looks the artist up by MBID instead of fetching the whole library', async () => {
    const client = mockLidarrClient()
    client.findArtistByMbid.mockResolvedValue({ id: 99, foreignArtistId: 'a1' })
    client.getAlbums.mockResolvedValue([
      { id: 7, foreignAlbumId: 'rg-1', monitored: false, title: 'One' },
    ])

    const target = createLidarrTarget(1, { url: 'http://lidarr:8686', apiKey: 'abc' })
    await target.addAlbum?.(
      { artistMbid: 'a1', artistName: 'Artist', releaseGroupMbid: 'rg-1' },
      { qualityProfileId: 1, metadataProfileId: 1, rootFolderId: 1 },
    )

    expect(client.findArtistByMbid).toHaveBeenCalledWith('a1')
    expect(client.getArtists).not.toHaveBeenCalled()
  })

  it('does not poll for an already-tracked artist with the album absent', async () => {
    const client = mockLidarrClient()
    client.findArtistByMbid.mockResolvedValue({ id: 99, foreignArtistId: 'a1' })
    client.getAlbums.mockResolvedValue([])

    const target = createLidarrTarget(1, {
      url: 'http://lidarr:8686',
      apiKey: 'abc',
    })

    const result = await target.addAlbum?.(
      { artistMbid: 'a1', artistName: 'Artist', releaseGroupMbid: 'rg-1' },
      { qualityProfileId: 1, metadataProfileId: 1, rootFolderId: 1 },
    )

    expect(result?.success).toBe(false)
    expect(client.getAlbums).toHaveBeenCalledTimes(1)
  })
})

describe('createLidarrTarget().unaddableAlbums', () => {
  it("uses a tracked artist's profile and the target default for new artists", async () => {
    const client = mockLidarrClient()
    client.findArtistByMbid.mockImplementation(async (mbid: string) =>
      mbid === 'tracked' ? { id: 9, foreignArtistId: 'tracked', metadataProfileId: 1 } : null,
    )
    const target = createLidarrTarget(1, {
      url: 'http://lidarr',
      apiKey: 'k',
      metadataProfileId: 5,
    })
    const compilation = { primaryType: 'Album', secondaryTypes: ['Compilation'] }

    const unaddable = await target.unaddableAlbums?.([
      { artistMbid: 'tracked', releaseGroupMbid: 'rg-tracked', types: compilation },
      { artistMbid: 'new', releaseGroupMbid: 'rg-new', types: compilation },
      {
        artistMbid: 'new',
        releaseGroupMbid: 'rg-studio',
        types: { primaryType: 'Album', secondaryTypes: [] },
      },
    ])

    expect([...(unaddable ?? [])]).toEqual(['rg-new'])
    expect(client.findArtistByMbid).toHaveBeenCalledTimes(2)
  })
})
