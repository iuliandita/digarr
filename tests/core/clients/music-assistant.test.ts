// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError } from '@/core/clients/http'
import { createMusicAssistantClient } from '@/core/clients/music-assistant'

const mockPost = vi.fn()

vi.mock('@/core/clients/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/clients/http')>()),
  createHttpClient: vi.fn(() => ({ post: mockPost, get: vi.fn() })),
}))

vi.mock('@/core/clients/media-server-queue', () => ({
  createMediaServerQueue: () => ({ add: (task: () => unknown) => task() }),
}))

const client = () => createMusicAssistantClient('http://ma:8095', 'sekrit-token')

function artist(n: number, extra: Record<string, unknown> = {}) {
  return { item_id: n, name: `Artist ${n}`, ...extra }
}

beforeEach(() => {
  mockPost.mockReset()
})

describe('music assistant client.getAllArtists()', () => {
  it('asks for full rows, not summaries, so MusicBrainz ids come through', async () => {
    mockPost.mockResolvedValueOnce([
      artist(1, {
        external_ids: [['musicbrainz_artistid', 'ABCDEF01-0000-4000-8000-000000000001']],
      }),
      artist(2, { external_ids: [['discogs_id', '5']] }),
      artist(3),
    ])

    const artists = await client().getAllArtists()

    expect(mockPost).toHaveBeenCalledWith('/api', {
      command: 'music/artists/library_items',
      args: { summary: false, limit: 500, offset: 0 },
    })
    expect(artists).toEqual([
      { id: '1', name: 'Artist 1', mbid: 'abcdef01-0000-4000-8000-000000000001' },
      { id: '2', name: 'Artist 2' },
      { id: '3', name: 'Artist 3' },
    ])
  })

  it('pages until a short page arrives', async () => {
    mockPost.mockResolvedValueOnce(Array.from({ length: 500 }, (_, i) => artist(i + 1)))
    mockPost.mockResolvedValueOnce([artist(501)])

    const artists = await client().getAllArtists()

    expect(artists).toHaveLength(501)
    const offsets = mockPost.mock.calls.map(
      (c) => (c[1] as { args: { offset: number } }).args.offset,
    )
    expect(offsets).toEqual([0, 500])
  })

  it('throws when the response is not a list, so the previous snapshot is kept', async () => {
    mockPost.mockResolvedValueOnce({ error: 'nope' })
    await expect(client().getAllArtists()).rejects.toThrow('unexpected response')
  })

  it('throws instead of returning a partial list at the page cap', async () => {
    mockPost.mockImplementation(async () => Array.from({ length: 500 }, (_, i) => artist(i + 1)))
    await expect(client().getAllArtists()).rejects.toThrow('refusing a partial list')
    expect(mockPost).toHaveBeenCalledTimes(200)
  })
})

describe('music assistant client.getAllAlbums()', () => {
  it('maps albums with their artist ids and year', async () => {
    mockPost.mockResolvedValueOnce([
      { item_id: 9, name: 'Album', year: 2001, artists: [{ item_id: 1 }, { item_id: 2 }] },
      { item_id: 10, name: 'No artists' },
    ])

    expect(await client().getAllAlbums()).toEqual([
      { id: '9', title: 'Album', artistIds: ['1', '2'], releaseYear: 2001 },
      { id: '10', title: 'No artists', artistIds: [] },
    ])
  })
})

describe('music assistant client.testConnection()', () => {
  it('reports the server version', async () => {
    mockPost.mockResolvedValueOnce({ server_version: '2.11.1' })
    const result = await client().testConnection()
    expect(result.success).toBe(true)
    expect(result.message).toContain('2.11.1')
  })

  it('rejects a server that is not Music Assistant', async () => {
    mockPost.mockResolvedValueOnce({ hello: 'world' })
    expect((await client().testConnection()).success).toBe(false)
  })
})

const local = { provider_domain: 'filesystem_local' }
const tidal = { provider_domain: 'tidal' }

describe('music assistant client local files', () => {
  it('drops local-only items only when asked to', async () => {
    mockPost.mockResolvedValue([
      { item_id: '1', name: 'Nas only', provider_mappings: [local] },
      { item_id: '2', name: 'Both', provider_mappings: [local, tidal] },
      { item_id: '3', name: 'Stream', provider_mappings: [tidal] },
      { item_id: '4', name: 'Unmapped' },
    ])
    const names = async (skipLocalFiles: boolean) =>
      (await createMusicAssistantClient('http://ma', 't', { skipLocalFiles }).getAllArtists()).map(
        (a) => a.name,
      )
    expect(await names(false)).toEqual(['Nas only', 'Both', 'Stream', 'Unmapped'])
    expect(await names(true)).toEqual(['Both', 'Stream', 'Unmapped'])
  })
})

describe('music assistant client favorites and similar artists', () => {
  const sadeId = 'abcdef01-0000-4000-8000-000000000001'

  it('reads favorite artists with their ids and the primary artist of albums and tracks', async () => {
    mockPost.mockImplementation(async (_url, { command, args }) => {
      expect(args.favorite).toBe(true)
      if (command === 'music/artists/library_items') {
        expect(args.summary).toBe(false)
        return [artist(1, { external_ids: [['musicbrainz_artistid', sadeId]] })]
      }
      return [
        { item_id: 2, name: command, artists: [{ item_id: 7, name: 'Main' }, { name: 'Guest' }] },
      ]
    })
    expect(await client().getFavorites()).toEqual({
      artists: [{ name: 'Artist 1', mbid: sadeId }],
      albumArtists: [{ name: 'Main', libraryId: '7' }],
      trackArtists: [{ name: 'Main', libraryId: '7' }],
    })
  })

  it('stops calling a server that no longer answers, but not after an HTTP error', async () => {
    const ma = client()
    mockPost.mockRejectedValueOnce(new HttpError(500, 'boom', 'http://ma:8095/api'))
    await expect(ma.getSimilarArtists('a')).rejects.toThrow('HTTP 500')
    mockPost.mockRejectedValueOnce(new Error('timed out'))
    await expect(ma.getSimilarArtists('b')).rejects.toThrow('timed out')
    await expect(ma.getSimilarArtists('c')).rejects.toThrow('timed out')
    expect(mockPost).toHaveBeenCalledTimes(2)
  })

  it('asks for similar artists only for an exact name match', async () => {
    mockPost.mockImplementation(async (_url, { command, args }) => {
      if (command === 'music/search')
        return {
          artists: [
            artist(8, { name: 'Sade Adu' }),
            artist(9, { name: 'Sade', provider: 'tidal' }),
          ],
        }
      expect(args).toEqual({ item_id: '9', provider_instance_id_or_domain: 'tidal' })
      return [{ name: 'Maxwell' }]
    })
    expect(await client().getSimilarArtists('sade')).toEqual([{ name: 'Maxwell' }])
    expect(await client().getSimilarArtists('Sad')).toEqual([])
  })
})
