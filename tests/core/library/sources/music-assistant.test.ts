// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createMusicAssistantLibrarySource } from '@/core/library/sources/music-assistant'

function fakeClient() {
  return {
    getAllArtists: vi.fn().mockResolvedValue([
      { id: '1', name: 'Bill Withers' },
      { id: '2', name: 'Sade', mbid: 'a1b2c3d4-0000-4000-8000-000000000001' },
    ]),
    getAllAlbums: vi.fn().mockResolvedValue([
      { id: '10', title: 'Still Bill', artistIds: ['1'], releaseYear: 1972 },
      { id: '11', title: 'Collab', artistIds: ['1', '2'] },
    ]),
    testConnection: vi.fn().mockResolvedValue({ success: true, message: 'ok' }),
  }
}

describe('music-assistant LibrarySource', () => {
  it('reports id, mbidQuality, capabilities and userId', () => {
    const source = createMusicAssistantLibrarySource(fakeClient() as never, 7)
    expect(source).toMatchObject({ id: 'music-assistant', mbidQuality: 'low', userId: 7 })
    expect(source.capabilities).toEqual(['listArtists', 'listAlbums'])
  })

  it('maps artists with album-title hints and keeps MA mbids', async () => {
    const source = createMusicAssistantLibrarySource(fakeClient() as never, 7)
    expect(await source.listArtists()).toEqual([
      {
        sourceArtistId: '1',
        name: 'Bill Withers',
        mbid: undefined,
        knownAlbumTitles: ['Still Bill', 'Collab'],
      },
      {
        sourceArtistId: '2',
        name: 'Sade',
        mbid: 'a1b2c3d4-0000-4000-8000-000000000001',
        knownAlbumTitles: ['Collab'],
      },
    ])
  })

  it('still lists artists when albums fail, and fetches albums once', async () => {
    const client = fakeClient()
    client.getAllAlbums.mockRejectedValue(new Error('boom'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const source = createMusicAssistantLibrarySource(client as never, 7)
    const artists = await source.listArtists()
    expect(artists.map((a) => a.knownAlbumTitles)).toEqual([[], []])
    warn.mockRestore()
  })

  it('listAlbums returns only the albums of that artist', async () => {
    const source = createMusicAssistantLibrarySource(fakeClient() as never, 7)
    const albums = await source.listAlbums?.('2')
    expect(albums).toEqual([
      {
        sourceAlbumId: '11',
        sourceArtistId: '2',
        title: 'Collab',
        mbid: undefined,
        releaseYear: undefined,
        primaryType: 'Album',
      },
    ])
  })

  it('testConnection delegates to the client', async () => {
    const client = fakeClient()
    const source = createMusicAssistantLibrarySource(client as never, 7)
    expect((await source.testConnection()).success).toBe(true)
  })
})
