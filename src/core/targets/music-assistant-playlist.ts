import { createHttpClient, HttpError } from '@/core/clients/http'
import { mediaServerTargetPolicy } from '@/core/clients/media-server-policy'
import type { ServiceTestResult } from '@/core/types'
import { errMsg, redactSecrets } from '@/core/validation'
import { baseTitle, matchTrack } from './music-assistant-match'
import { createPlaylistScope, playlistEndpoint } from './playlist-scope'
import type { DestinationTarget, PlaylistItem, PlaylistResult } from './types'

export type MusicAssistantPlaylistConfig = {
  /** Base URL of the Music Assistant server, e.g. http://music-assistant:8095 */
  url: string
  /** Long-lived Music Assistant API token (Settings > Profile > Authentication). */
  token: string
  /**
   * Music provider instance the playlist and tracks live in, e.g. `tidal--AbCdEf12`.
   * Playlists are created in this provider; only tracks that exist in it are added.
   */
  providerInstance: string
}

type MaArtist = { name?: string }
type MaMapping = { provider_instance?: string; item_id?: string | number }
type MaTrack = {
  name?: string
  version?: string
  artists?: MaArtist[]
  provider_mappings?: MaMapping[]
}
type MaPlaylist = { item_id?: string | number; provider_mappings?: MaMapping[] }
type MaProvider = { instance_id?: string; type?: string; name?: string; domain?: string }

const COVER_REFRESH_DELAY_MS = 10_000
const COVER_REFRESH_TIMEOUT_MS = 90_000

/**
 * Music Assistant exposes its commands as JSON over `POST /api`: `{ command, args }`.
 * A playlist is created in one streaming provider instance (Tidal, Qobuz, ...), so the
 * target needs the instance id in addition to the server URL and token.
 */
export function createMusicAssistantPlaylistTarget(
  targetId: number,
  config: MusicAssistantPlaylistConfig,
): DestinationTarget {
  const { url, token } = config
  // Config comes from stored JSON, so the field can be missing or not a string.
  const providerInstance =
    typeof config.providerInstance === 'string' ? config.providerInstance.trim() : ''
  const client = createHttpClient({
    baseUrl: url.replace(/\/+$/, ''),
    targetPolicy: mediaServerTargetPolicy(),
    timeout: 30_000,
    headers: { Authorization: `Bearer ${token}` },
  })

  function redactError(error: unknown): string {
    let message = redactSecrets(errMsg(error))
    if (token) message = message.replaceAll(token, '[REDACTED]')
    return message.replaceAll('[redacted]', '[REDACTED]')
  }

  async function command<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    try {
      // Writes are not retried: a repeated create would make a second playlist.
      return await client.post<T>('/api', { command: name, args }, { retries: 0 })
    } catch (error) {
      if (error instanceof HttpError) {
        throw new Error(`Music Assistant HTTP ${error.status}: ${redactError(error.body)}`)
      }
      throw new Error(redactError(error))
    }
  }

  // Providers create the cover shortly after tracks are added; Music Assistant keeps its
  // placeholder until the item is refreshed. Never fails the export.
  function scheduleCoverRefresh(playlistId: string): void {
    const timer = setTimeout(async () => {
      try {
        // When the provider cannot find the playlist, a refresh would relink it to another
        // playlist with the same name.
        if ((await playlistTracks(playlistId)).length === 0) return
        await client.post(
          '/api',
          {
            command: 'music/refresh_item',
            args: { media_item: `library://playlist/${playlistId}` },
          },
          { retries: 0, timeout: COVER_REFRESH_TIMEOUT_MS },
        )
      } catch (error: unknown) {
        console.warn(`[music-assistant] cover refresh failed: ${redactError(error)}`)
      }
    }, COVER_REFRESH_DELAY_MS)
    timer.unref?.()
  }

  function trackUri(track: MaTrack): string | null {
    const mapping = track.provider_mappings?.find(
      (m) => m.provider_instance === providerInstance && m.item_id != null,
    )
    return mapping ? `${providerInstance}://track/${mapping.item_id}` : null
  }

  async function searchTrackUri(
    query: string,
    artistName: string,
    trackName: string,
  ): Promise<string | null> {
    const res = await command<{ tracks?: MaTrack[] }>('music/search', {
      search_query: query,
      media_types: ['track'],
      limit: 10,
    })
    const tracks = (res.tracks ?? []).filter((t) => trackUri(t) !== null)
    const uris = new Map<string, string>()
    const candidates = tracks.map((t, i) => {
      const id = String(i)
      uris.set(id, trackUri(t) as string)
      return {
        id,
        name: t.name ?? '',
        version: t.version,
        artists: (t.artists ?? []).map((a) => a.name ?? ''),
      }
    })
    const best = matchTrack(candidates, artistName, trackName)
    return best === null ? null : (uris.get(best) ?? null)
  }

  async function findTrackUri(artistName: string, trackName: string): Promise<string | null> {
    const found = await searchTrackUri(`${artistName} ${trackName}`, artistName, trackName)
    const short = baseTitle(trackName)
    // A long qualifier in the query can push the track out of the results.
    if (found !== null || !short || short === trackName) return found
    return searchTrackUri(`${artistName} ${short}`, artistName, trackName)
  }

  async function resolveTracks(items: PlaylistItem[]): Promise<string[]> {
    const uris: string[] = []
    for (const item of items) {
      if (!item.trackName?.trim()) continue
      const uri = await findTrackUri(item.artistName, item.trackName)
      if (uri !== null && !uris.includes(uri)) uris.push(uri)
    }
    return uris
  }

  function failure(error: unknown, playlistId?: string): PlaylistResult {
    return {
      success: false,
      targetType: 'music-assistant-playlist',
      targetId,
      ...(playlistId ? { playlistId } : {}),
      error: redactError(error),
    }
  }

  function result(
    playlistId: string,
    name: string,
    uris: string[],
    itemCount: number,
  ): PlaylistResult {
    return {
      success: true,
      targetType: 'music-assistant-playlist',
      targetId,
      playlistId,
      playlistName: name,
      itemsAdded: uris.length,
      itemsSkipped: itemCount - uris.length,
    }
  }

  async function playlistTracks(playlistId: string): Promise<Array<{ position?: number }>> {
    return (
      (await command<Array<{ position?: number }>>('music/playlists/playlist_tracks', {
        item_id: playlistId,
        provider_instance_id_or_domain: 'library',
        force_refresh: true,
        // The default is 500: a bigger playlist would only be cleared in part. 0 means all.
        limit: 0,
      })) ?? []
    )
  }

  async function waitForPlaylistLength(
    playlistId: string,
    done: (length: number) => boolean,
  ): Promise<void> {
    for (let attempt = 0; attempt < 15; attempt++) {
      if (done((await playlistTracks(playlistId)).length)) return
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
    throw new Error('Music Assistant did not finish clearing the playlist')
  }

  async function musicProviders(): Promise<MaProvider[]> {
    const providers = await command<MaProvider[]>('config/providers')
    return (Array.isArray(providers) ? providers : []).filter((p) => p.type === 'music')
  }

  /**
   * Library ids are only unique per Music Assistant database: after a reinstall they start from 1
   * again. Never clear a playlist that does not belong to the configured provider instance.
   */
  async function assertPlaylistInProvider(playlistId: string): Promise<void> {
    const playlist = await command<MaPlaylist | null>('music/playlists/get', {
      item_id: playlistId,
      provider_instance_id_or_domain: 'library',
    })
    const owned = playlist?.provider_mappings?.some((m) => m.provider_instance === providerInstance)
    if (!owned) {
      throw new Error(
        `Music Assistant playlist ${playlistId} is not in provider instance ${providerInstance}; it was not changed`,
      )
    }
  }

  return {
    id: `music-assistant-playlist-${targetId}`,
    name: 'Music Assistant Playlist',
    type: 'music-assistant-playlist',
    capabilities: ['createPlaylist'],

    async openPlaylistExportSession(items) {
      const itemCount = items.length
      try {
        if (!providerInstance) throw new Error('Music Assistant provider instance is not set')
        // The server id keeps a reinstalled server (library ids start from 1 again) from being
        // mistaken for the one a stored playlist id belongs to.
        const info = await command<{ server_id?: string }>('info')
        const serverId = typeof info?.server_id === 'string' ? info.server_id.trim() : ''
        if (!serverId) throw new Error('Music Assistant did not report a server ID')
        const scope = createPlaylistScope('music-assistant-playlist', [
          playlistEndpoint(url),
          serverId,
          providerInstance,
        ])
        const uris = await resolveTracks(items)
        if (uris.length === 0) throw new Error('No usable Music Assistant tracks to export')
        return {
          scope,
          async createPlaylist(name, onCreated) {
            let playlistId: string | undefined
            try {
              const created = await command<MaPlaylist>('music/playlists/create_playlist', {
                name,
                provider_instance_or_domain: providerInstance,
                // Without this Music Assistant may fall back to another account of the same provider.
                strict_provider_instance: true,
              })
              if (created?.item_id == null || !String(created.item_id).trim()) {
                throw new Error('Music Assistant did not return a playlist ID')
              }
              playlistId = String(created.item_id)
              await onCreated(playlistId)
              await command('music/playlists/add_playlist_tracks', {
                db_playlist_id: playlistId,
                uris,
              })
              scheduleCoverRefresh(playlistId)
              return result(playlistId, name, uris, itemCount)
            } catch (error) {
              return failure(error, playlistId)
            }
          },
          async replacePlaylist(playlistId, name) {
            try {
              // Music Assistant cannot rename a provider playlist, so `name` is only reported back.
              await assertPlaylistInProvider(playlistId)
              const existing = await playlistTracks(playlistId)
              const positions = existing
                .map((t) => t.position)
                .filter((p): p is number => Number.isSafeInteger(p))
              if (positions.length > 0) {
                await command('music/playlists/remove_playlist_tracks', {
                  db_playlist_id: playlistId,
                  positions_to_remove: positions,
                })
                // The provider applies removals asynchronously; tracks added before it settles get lost.
                await waitForPlaylistLength(playlistId, (n) => n === 0)
              }
              await command('music/playlists/add_playlist_tracks', {
                db_playlist_id: playlistId,
                uris,
              })
              scheduleCoverRefresh(playlistId)
              return result(playlistId, name, uris, itemCount)
            } catch (error) {
              return failure(error, playlistId)
            }
          },
          async readBackTrackCount(playlistId) {
            // The streaming provider applies additions with a delay; wait until the count settles.
            let count = (await playlistTracks(playlistId)).length
            for (let attempt = 0; attempt < 10 && count !== uris.length; attempt++) {
              await new Promise((resolve) => setTimeout(resolve, 2000))
              count = (await playlistTracks(playlistId)).length
            }
            return count
          },
        }
      } catch (error) {
        throw new Error(redactError(error))
      }
    },

    async testConnection(): Promise<ServiceTestResult> {
      try {
        const info = await command<{ server_version?: string }>('info')
        const instances = await musicProviders()
        const listed = instances
          .map((p) => `${p.instance_id}${p.name || p.domain ? ` (${p.name ?? p.domain})` : ''}`)
          .join(', ')
        const available = instances.length
          ? `Available music provider instances: ${listed}`
          : 'Music Assistant has no music provider configured'
        if (!providerInstance) {
          return {
            success: false,
            message: `Music Assistant provider instance is not set. ${available}`,
          }
        }
        if (!instances.some((p) => p.instance_id === providerInstance)) {
          return {
            success: false,
            message: `Music Assistant has no music provider instance "${providerInstance}". ${available}`,
          }
        }
        return {
          success: true,
          message:
            `Connected to Music Assistant ${info?.server_version ?? ''} (${providerInstance})`.replace(
              /\s+\(/,
              ' (',
            ),
        }
      } catch (err: unknown) {
        return { success: false, message: redactError(err) }
      }
    },
  }
}
