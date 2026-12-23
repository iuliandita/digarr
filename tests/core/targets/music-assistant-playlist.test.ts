// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PlaylistItem } from '@/core/targets/types'

// Playlist targets resolve and pin their server; offline, hostnames resolve to themselves.
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async (host: string) => ({ address: host, family: 4 })),
}))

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

const INFO = { server_id: 'srv-1', server_version: '2.11.1' }

type Handler = (args: Record<string, unknown>) => unknown

/** A Music Assistant that answers by command name; an unexpected command fails the request. */
function fakeMa(handlers: Record<string, Handler>) {
  mockFetch.mockImplementation(async (_url: string, init: RequestInit) => {
    const { command, args } = JSON.parse(String(init.body))
    const handler = handlers[command]
    if (!handler) return json({ error: `unexpected command ${command}` }, 500)
    return json(handler(args))
  })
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
    expect(result.message).toContain('tidal--other')
  })

  it('lists the available instances with their names when the instance is unknown', async () => {
    fakeMa({
      info: () => INFO,
      'config/providers': () => [
        { instance_id: 'tidal--other', type: 'music', name: 'Tidal' },
        { instance_id: 'filesystem--x', type: 'music', domain: 'filesystem_local' },
        { instance_id: 'sendspin--y', type: 'player', domain: 'sendspin' },
      ],
    })
    const result = await createMusicAssistantPlaylistTarget(1, CONFIG).testConnection()
    expect(result.success).toBe(false)
    expect(result.message).toContain('tidal--other (Tidal)')
    expect(result.message).toContain('filesystem--x (filesystem_local)')
    expect(result.message).not.toContain('sendspin--y')
  })

  it('reports a missing provider instance instead of throwing', async () => {
    fakeMa({
      info: () => INFO,
      'config/providers': () => [{ instance_id: INSTANCE, type: 'music', name: 'Tidal' }],
    })
    const target = createMusicAssistantPlaylistTarget(1, {
      url: CONFIG.url,
      token: CONFIG.token,
    } as unknown as typeof CONFIG)
    const result = await target.testConnection()
    expect(result.success).toBe(false)
    expect(result.message).toContain('provider instance is not set')
    expect(result.message).toContain(INSTANCE)
    await expect(target.openPlaylistExportSession?.(ITEMS)).rejects.toThrow('not set')
  })

  it('redacts the token from failures', async () => {
    mockFetch.mockResolvedValueOnce(json({ error: 'bad sekrit-token' }, 401))
    const result = await createMusicAssistantPlaylistTarget(1, CONFIG).testConnection()
    expect(result.success).toBe(false)
    expect(result.message).not.toContain('sekrit-token')
  })

  it('creates a playlist with exact artist+title matches from the configured instance', async () => {
    mockFetch.mockResolvedValueOnce(json(INFO))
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
    expect(calls[0]?.command).toBe('info')
    expect(calls[3]).toEqual({
      command: 'music/playlists/create_playlist',
      args: {
        name: 'Digarr',
        provider_instance_or_domain: INSTANCE,
        strict_provider_instance: true,
      },
    })
    expect(calls[4]).toEqual({
      command: 'music/playlists/add_playlist_tracks',
      args: { db_playlist_id: '42', uris: [`${INSTANCE}://track/2`] },
    })
  })

  it('rejects when nothing resolves', async () => {
    fakeMa({ info: () => INFO, 'music/search': () => ({ tracks: [] }) })
    await expect(
      createMusicAssistantPlaylistTarget(1, CONFIG).openPlaylistExportSession?.(ITEMS),
    ).rejects.toThrow('No usable Music Assistant tracks')
  })

  it('replaces a playlist by removing the existing positions first', async () => {
    mockFetch.mockResolvedValueOnce(json(INFO))
    mockFetch.mockResolvedValueOnce(json({ tracks: [track('Fall In Love', 'Slum Village', '2')] }))
    const session = await createMusicAssistantPlaylistTarget(1, CONFIG).openPlaylistExportSession?.(
      [ITEMS[0] as PlaylistItem],
    )
    mockFetch.mockResolvedValueOnce(
      json({ provider_mappings: [{ provider_instance: INSTANCE, item_id: 'p1' }] }),
    )
    mockFetch.mockResolvedValueOnce(json([{ position: 1 }, { position: 2 }]))
    mockFetch.mockResolvedValueOnce(json(null))
    mockFetch.mockResolvedValueOnce(json([]))
    mockFetch.mockResolvedValueOnce(json(null))
    const res = await session?.replacePlaylist('42', 'Digarr')
    expect(res?.success).toBe(true)
    const calls = bodies().slice(2)
    expect(calls[0]).toEqual({
      command: 'music/playlists/get',
      args: { item_id: '42', provider_instance_id_or_domain: 'library' },
    })
    expect(calls[2]).toEqual({
      command: 'music/playlists/remove_playlist_tracks',
      args: { db_playlist_id: '42', positions_to_remove: [1, 2] },
    })
    expect(calls[3]?.command).toBe('music/playlists/playlist_tracks')
    expect(calls[4]?.command).toBe('music/playlists/add_playlist_tracks')
  })

  describe('replacing a playlist with more than 500 tracks', () => {
    it('reads and clears every track, not just the first page', async () => {
      let stored = Array.from({ length: 700 }, (_, i) => ({ position: i + 1 }))
      const added: string[][] = []
      fakeMa({
        info: () => INFO,
        'music/search': () => ({ tracks: [track('Fall In Love', 'Slum Village', '2')] }),
        'music/playlists/get': () => ({
          provider_mappings: [{ provider_instance: INSTANCE, item_id: 'p1' }],
        }),
        // Like Music Assistant: 500 by default, everything for limit 0.
        'music/playlists/playlist_tracks': (args) =>
          args.limit === 0 ? stored : stored.slice(0, (args.limit as number | undefined) ?? 500),
        'music/playlists/remove_playlist_tracks': (args) => {
          const gone = new Set(args.positions_to_remove as number[])
          stored = stored.filter((t) => !gone.has(t.position))
          return null
        },
        'music/playlists/add_playlist_tracks': (args) => {
          added.push(args.uris as string[])
          return null
        },
      })
      const session = await createMusicAssistantPlaylistTarget(
        1,
        CONFIG,
      ).openPlaylistExportSession?.([ITEMS[0] as PlaylistItem])

      const res = await session?.replacePlaylist('42', 'Digarr')

      expect(res?.success).toBe(true)
      const remove = bodies().find((b) => b.command === 'music/playlists/remove_playlist_tracks')
      expect(remove?.args.positions_to_remove).toHaveLength(700)
      expect(stored).toHaveLength(0)
      expect(added).toEqual([[`${INSTANCE}://track/2`]])
      const reads = bodies().filter((b) => b.command === 'music/playlists/playlist_tracks')
      expect(reads.length).toBeGreaterThan(0)
      for (const read of reads) expect(read.args.limit).toBe(0)
    })

    it('reads back the whole playlist for the track count', async () => {
      fakeMa({
        info: () => INFO,
        'music/search': () => ({ tracks: [track('Fall In Love', 'Slum Village', '2')] }),
        'music/playlists/playlist_tracks': (args) =>
          Array.from({ length: args.limit === 0 ? 1 : 500 }, (_, i) => ({ position: i + 1 })),
      })
      const session = await createMusicAssistantPlaylistTarget(
        1,
        CONFIG,
      ).openPlaylistExportSession?.([ITEMS[0] as PlaylistItem])
      expect(await session?.readBackTrackCount?.('42')).toBe(1)
    })
  })

  it('refuses to clear a playlist that is not in the configured provider instance', async () => {
    const removed = vi.fn()
    fakeMa({
      info: () => INFO,
      'music/search': () => ({ tracks: [track('Fall In Love', 'Slum Village', '2')] }),
      // e.g. a reinstalled server whose library ids start from 1 again
      'music/playlists/get': () => ({
        provider_mappings: [{ provider_instance: 'filesystem--x', item_id: 'p1' }],
      }),
      'music/playlists/playlist_tracks': () => [{ position: 1 }],
      'music/playlists/remove_playlist_tracks': removed,
    })
    const session = await createMusicAssistantPlaylistTarget(1, CONFIG).openPlaylistExportSession?.(
      [ITEMS[0] as PlaylistItem],
    )
    const res = await session?.replacePlaylist('42', 'Digarr')
    expect(res).toMatchObject({ success: false, playlistId: '42' })
    expect(res?.error).toContain('not in provider instance')
    expect(removed).not.toHaveBeenCalled()
  })

  it('refuses a playlist without any provider mapping', async () => {
    fakeMa({
      info: () => INFO,
      'music/search': () => ({ tracks: [track('Fall In Love', 'Slum Village', '2')] }),
      'music/playlists/get': () => ({}),
    })
    const session = await createMusicAssistantPlaylistTarget(1, CONFIG).openPlaylistExportSession?.(
      [ITEMS[0] as PlaylistItem],
    )
    expect((await session?.replacePlaylist('42', 'Digarr'))?.success).toBe(false)
  })

  it('scopes playlists to the Music Assistant server, so a reinstall gets a new playlist', async () => {
    const scopeFor = async (serverId: string, instance = INSTANCE) => {
      fakeMa({
        info: () => ({ server_id: serverId }),
        'music/search': () => ({ tracks: [track('Fall In Love', 'Slum Village', '2', instance)] }),
      })
      const target = createMusicAssistantPlaylistTarget(1, {
        ...CONFIG,
        providerInstance: instance,
      })
      return (await target.openPlaylistExportSession?.([ITEMS[0] as PlaylistItem]))?.scope
    }
    const first = await scopeFor('srv-1')
    expect(await scopeFor('srv-1')).toBe(first)
    expect(await scopeFor('srv-2')).not.toBe(first)
    expect(await scopeFor('srv-1', 'tidal--other')).not.toBe(first)
  })

  it('fails when the server does not report an id', async () => {
    fakeMa({ info: () => ({ server_version: '2.11.1' }) })
    await expect(
      createMusicAssistantPlaylistTarget(1, CONFIG).openPlaylistExportSession?.(ITEMS),
    ).rejects.toThrow('server ID')
  })

  it('waits for the provider to apply the added tracks when reading back the count', async () => {
    mockFetch.mockResolvedValueOnce(json(INFO))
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

  it('refreshes the cover in the background, but only while the provider has the playlist', async () => {
    vi.useFakeTimers()
    let tracks = [{ position: 0 }]
    try {
      mockFetch.mockImplementation(async (_url, init: RequestInit) => {
        const { command } = JSON.parse(String(init.body))
        if (command === 'info') return json(INFO)
        if (command === 'music/search')
          return json({ tracks: [track('Fall In Love', 'Slum Village', '2')] })
        if (command === 'music/playlists/create_playlist') return json({ item_id: '7' })
        if (command === 'music/playlists/playlist_tracks') return json(tracks)
        if (command === 'music/refresh_item') return json({ error: 'busy' }, 500)
        return json(null)
      })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const target = createMusicAssistantPlaylistTarget(1, CONFIG)
      const session = await target.openPlaylistExportSession?.(ITEMS.slice(0, 1))
      const created = await session?.createPlaylist('Mix', async () => {})
      expect(created?.success).toBe(true)
      expect(bodies().some((b) => b.command === 'music/refresh_item')).toBe(false)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(bodies().at(-1)).toEqual({
        command: 'music/refresh_item',
        args: { media_item: 'library://playlist/7' },
      })
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('cover refresh failed'))

      tracks = []
      await session?.createPlaylist('Mix', async () => {})
      await vi.advanceTimersByTimeAsync(10_000)
      expect(bodies().filter((b) => b.command === 'music/refresh_item')).toHaveLength(1)
      warn.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })
})
