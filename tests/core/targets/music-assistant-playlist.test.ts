// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PlaylistItem } from '@/core/targets/types'

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

const { createMusicAssistantPlaylistTarget } = await import(
  '@/core/targets/music-assistant-playlist'
)

const INSTANCE = 'tidal--AbCdEf12'
const CONFIG = { url: 'http://ma:8095', token: 'sekrit-token', providerInstance: INSTANCE }

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status })
}

function track(name: string, artist: string, id: string, instance = INSTANCE) {
  return {
    name,
    artists: [{ name: artist }],
    provider_mappings: [{ provider_instance: instance, item_id: id }],
  }
}

function bodies(): Array<{ command: string; args: Record<string, unknown> }> {
  return mockFetch.mock.calls.map((call) => JSON.parse(String((call[1] as RequestInit).body)))
}

const ITEMS: PlaylistItem[] = [
  { artistName: 'Slum Village', artistMbid: 'a', trackName: 'Fall In Love' },
  { artistName: 'Masta Ace', artistMbid: 'b', trackName: 'Born to Roll' },
  { artistName: 'No Track', artistMbid: 'c' },
]

afterEach(() => mockFetch.mockReset())

describe('createMusicAssistantPlaylistTarget()', () => {
  it('sends the bearer token to POST /api', async () => {
    mockFetch.mockResolvedValueOnce(json({ server_version: '2.10.15' }))
    mockFetch.mockResolvedValueOnce(json([{ instance_id: INSTANCE, type: 'music' }]))
    const result = await createMusicAssistantPlaylistTarget(1, CONFIG).testConnection()
    expect(result.success).toBe(true)
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://ma:8095/api')
    expect(init.method).toBe('POST')
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer sekrit-token')
  })

  it('fails the connection test for an unknown provider instance', async () => {
    mockFetch.mockResolvedValueOnce(json({ server_version: '2.10.15' }))
    mockFetch.mockResolvedValueOnce(json([{ instance_id: 'tidal--other', type: 'music' }]))
    const result = await createMusicAssistantPlaylistTarget(1, CONFIG).testConnection()
    expect(result.success).toBe(false)
    expect(result.message).toContain(INSTANCE)
  })

  it('redacts the token from failures', async () => {
    mockFetch.mockResolvedValueOnce(json({ error: 'bad sekrit-token' }, 401))
    const result = await createMusicAssistantPlaylistTarget(1, CONFIG).testConnection()
    expect(result.success).toBe(false)
    expect(result.message).not.toContain('sekrit-token')
  })

  it('creates a playlist with exact artist+title matches from the configured instance', async () => {
    mockFetch.mockResolvedValueOnce(
      json({
        tracks: [
          track('Fall In Love (Remix)', 'Slum Village', '1'),
          track('Fall In Love', 'Slum Village', '2'),
        ],
      }),
    )
    mockFetch.mockResolvedValueOnce(
      json({ tracks: [track('Born to Roll', 'Masta Ace', '3', 'tidal--someone-else')] }),
    )
    mockFetch.mockResolvedValueOnce(json({ item_id: '42' }))
    mockFetch.mockResolvedValueOnce(json(null))

    const target = createMusicAssistantPlaylistTarget(7, CONFIG)
    const session = await target.openPlaylistExportSession?.(ITEMS)
    expect(session?.scope).toMatch(/^v1:/)
    const onCreated = vi.fn().mockResolvedValue(undefined)
    const res = await session?.createPlaylist('Digarr', onCreated)

    expect(res).toMatchObject({ success: true, playlistId: '42', itemsAdded: 1, itemsSkipped: 2 })
    expect(onCreated).toHaveBeenCalledWith('42')
    const calls = bodies()
    expect(calls[2]).toEqual({
      command: 'music/playlists/create_playlist',
      args: { name: 'Digarr', provider_instance_or_domain: INSTANCE },
    })
    expect(calls[3]).toEqual({
      command: 'music/playlists/add_playlist_tracks',
      args: { db_playlist_id: '42', uris: [`${INSTANCE}://track/2`] },
    })
  })

  it('rejects when nothing resolves', async () => {
    mockFetch.mockImplementation(async () => json({ tracks: [] }))
    await expect(
      createMusicAssistantPlaylistTarget(1, CONFIG).openPlaylistExportSession?.(ITEMS),
    ).rejects.toThrow('No usable Music Assistant tracks')
  })

  it('replaces a playlist by removing the existing positions first', async () => {
    mockFetch.mockResolvedValueOnce(json({ tracks: [track('Fall In Love', 'Slum Village', '2')] }))
    const session = await createMusicAssistantPlaylistTarget(1, CONFIG).openPlaylistExportSession?.(
      [ITEMS[0] as PlaylistItem],
    )
    mockFetch.mockResolvedValueOnce(json([{ position: 1 }, { position: 2 }]))
    mockFetch.mockResolvedValueOnce(json(null))
    mockFetch.mockResolvedValueOnce(json([]))
    mockFetch.mockResolvedValueOnce(json(null))
    const res = await session?.replacePlaylist('42', 'Digarr')
    expect(res?.success).toBe(true)
    const calls = bodies().slice(1)
    expect(calls[1]).toEqual({
      command: 'music/playlists/remove_playlist_tracks',
      args: { db_playlist_id: '42', positions_to_remove: [1, 2] },
    })
    expect(calls[2]?.command).toBe('music/playlists/playlist_tracks')
    expect(calls[3]?.command).toBe('music/playlists/add_playlist_tracks')
  })

  it('waits for the provider to apply the added tracks when reading back the count', async () => {
    mockFetch.mockResolvedValueOnce(json({ tracks: [track('Fall In Love', 'Slum Village', '2')] }))
    const session = await createMusicAssistantPlaylistTarget(1, CONFIG).openPlaylistExportSession?.(
      [ITEMS[0] as PlaylistItem],
    )
    vi.useFakeTimers()
    mockFetch.mockResolvedValueOnce(json([]))
    mockFetch.mockResolvedValueOnce(json([{ position: 1 }]))
    const pending = session?.readBackTrackCount?.('42')
    await vi.advanceTimersByTimeAsync(2000)
    expect(await pending).toBe(1)
    vi.useRealTimers()
  })
})
