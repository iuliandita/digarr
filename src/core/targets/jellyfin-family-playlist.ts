import { createHttpClient, HttpError } from '@/core/clients/http'
import { mediaServerTargetPolicy } from '@/core/clients/media-server-policy'
import type { ServiceTestResult } from '@/core/types'
import { errMsg } from '@/core/validation'
import { pickBestTrackMatch } from './playlist-match'
import { createPlaylistScope, playlistEndpoint } from './playlist-scope'
import type { DestinationTarget, PlaylistItem, PlaylistResult, TargetType } from './types'

const PLAYLIST_WRITE_CHUNK = 100
const GUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i

export type JellyfinFamilyPlaylistConfig = {
  url: string
  apiKey: string
  userId: string
  skipTlsVerify?: boolean
}

type JellyfinFamilyPlaylistOptions = {
  type: Extract<TargetType, 'emby-playlist' | 'jellyfin-playlist'>
  serviceName: 'Emby' | 'Jellyfin'
}

export function createJellyfinFamilyPlaylistTarget(
  targetId: number,
  config: JellyfinFamilyPlaylistConfig,
  { type, serviceName }: JellyfinFamilyPlaylistOptions,
): DestinationTarget {
  const { url, apiKey, skipTlsVerify } = config
  let userId = config.userId
  const client = createHttpClient({
    baseUrl: url.replace(/\/+$/, ''),
    targetPolicy: mediaServerTargetPolicy(),
    // Jellyfin 12 rejects X-Emby-Token.
    headers:
      type === 'jellyfin-playlist'
        ? { Authorization: `MediaBrowser Token="${apiKey}"` }
        : { 'X-Emby-Token': apiKey },
    timeout: 10_000,
    skipTlsVerify,
  })

  function redact(message: string): string {
    return apiKey ? message.replaceAll(apiKey, '[REDACTED]') : message
  }

  function validId(value: unknown): value is string {
    return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(value)
  }

  function identity(value: string): string {
    return GUID_RE.test(value) ? value.replaceAll('-', '').toLowerCase() : value
  }

  function rethrowProviderError(error: unknown): never {
    if (error instanceof HttpError) {
      throw new Error(`${serviceName} API ${error.status}: ${redact(error.body)}`)
    }
    throw new Error(redact(errMsg(error)))
  }

  async function get<T>(path: string): Promise<T> {
    try {
      return await client.get<T>(path)
    } catch (error) {
      rethrowProviderError(error)
    }
  }

  // Jellyfin connections may hold a username, which its item and playlist routes reject.
  async function resolveUserId(): Promise<void> {
    if (type !== 'jellyfin-playlist' || GUID_RE.test(userId)) return
    const users = await get<Array<{ Id: string; Name: string }>>('/Users')
    const match = users.find((user) => user.Name.toLowerCase() === userId.toLowerCase())
    if (!match) throw new Error(`Jellyfin user "${userId}" not found`)
    userId = match.Id
  }

  async function postOnce<T>(path: string, body: unknown): Promise<T> {
    try {
      return await client.post<T>(path, body, { retries: 0 })
    } catch (error) {
      rethrowProviderError(error)
    }
  }

  // Chunked because long ID lists exceed server query-length limits.
  async function addItems(playlistId: string, itemIds: string[]): Promise<void> {
    for (let i = 0; i < itemIds.length; i += PLAYLIST_WRITE_CHUNK) {
      const params = new URLSearchParams({
        Ids: itemIds.slice(i, i + PLAYLIST_WRITE_CHUNK).join(','),
        UserId: userId,
      })
      try {
        await client.postVoid(
          `/Playlists/${encodeURIComponent(playlistId)}/Items?${params}`,
          undefined,
          { retries: 0 },
        )
      } catch (error) {
        rethrowProviderError(error)
      }
    }
  }

  function createRemotePlaylist(name: string, itemIds: string[]): Promise<{ Id?: string }> {
    const playlist = { Name: name, UserId: userId, MediaType: 'Audio' }
    if (type === 'jellyfin-playlist') return postOnce('/Playlists', { ...playlist, Ids: itemIds })
    // Emby only reads these from the query string.
    return postOnce(
      `/Playlists?${new URLSearchParams({ ...playlist, Ids: itemIds.join(',') })}`,
      {},
    )
  }

  async function searchTrack(artistName: string, trackName: string): Promise<string | null> {
    const params = new URLSearchParams({
      // Matches track names only, so adding the artist finds nothing.
      searchTerm: trackName,
      IncludeItemTypes: 'Audio',
      Recursive: 'true',
      Limit: '200',
      Fields: 'Name,AlbumArtist,Artists',
    })
    const response = await get<{
      Items: Array<{ Id: string; Name: string; AlbumArtist?: string; Artists?: string[] }>
    }>(`/Users/${encodeURIComponent(userId)}/Items?${params.toString()}`)

    return pickBestTrackMatch(
      (response.Items ?? []).map((item) => ({
        id: item.Id,
        title: item.Name,
        artists: [item.AlbumArtist, ...(item.Artists ?? [])].filter((artist): artist is string =>
          Boolean(artist),
        ),
      })),
      artistName,
      trackName,
    )
  }

  async function resolveItems(items: PlaylistItem[], validateIds = false): Promise<string[]> {
    const ids: string[] = []
    for (const item of items) {
      if (!item.trackName?.trim()) continue
      const id = await searchTrack(item.artistName, item.trackName)
      if (id) {
        if (validateIds && !validId(id))
          throw new Error(`${serviceName} returned an invalid track ID`)
        ids.push(id)
      }
    }
    return ids
  }

  function failure(error: unknown, playlistId?: string): PlaylistResult {
    return { success: false, targetType: type, targetId, playlistId, error: redact(errMsg(error)) }
  }

  return {
    id: `${type}-${targetId}`,
    name: `${serviceName} Playlist`,
    type,
    capabilities: ['createPlaylist'],

    async openPlaylistExportSession(items) {
      try {
        if (items.length === 0) throw new Error('No playlist tracks were provided')
        const info = await get<{ Id?: string }>('/System/Info')
        if (!validId(info.Id)) throw new Error(`${serviceName} did not return a server ID`)
        await resolveUserId()
        const user = await get<{ Id?: string; ServerId?: string }>(
          `/Users/${encodeURIComponent(userId)}`,
        )
        if (!validId(user.Id) || identity(user.Id) !== identity(userId)) {
          throw new Error(`${serviceName} returned a different playlist user`)
        }
        if (user.ServerId !== undefined && user.ServerId !== info.Id) {
          throw new Error(`${serviceName} returned a different server for the playlist user`)
        }
        const itemIds = await resolveItems(items, true)
        if (itemIds.length === 0) {
          throw new Error(`No playlist tracks were found in the ${serviceName} library`)
        }
        const scope = createPlaylistScope(type, [playlistEndpoint(url), info.Id, identity(user.Id)])
        const success = (playlistId: string, name: string): PlaylistResult => ({
          success: true,
          targetType: type,
          targetId,
          playlistId,
          playlistName: name,
          itemsAdded: itemIds.length,
          itemsSkipped: items.length - itemIds.length,
        })
        return {
          scope,
          async createPlaylist(name, onCreated) {
            let playlistId: string | undefined
            try {
              const firstBatch =
                type === 'emby-playlist' ? itemIds.slice(0, PLAYLIST_WRITE_CHUNK) : itemIds
              const playlist = await createRemotePlaylist(name, firstBatch)
              if (!validId(playlist.Id))
                throw new Error(`${serviceName} did not return a playlist ID`)
              playlistId = playlist.Id
              await onCreated(playlistId)
              await addItems(playlistId, itemIds.slice(firstBatch.length))
              return success(playlistId, name)
            } catch (error) {
              return failure(error, playlistId)
            }
          },
          async replacePlaylist(playlistId, _name) {
            try {
              if (!validId(playlistId)) throw new Error('Invalid playlist ID')
              const encodedId = encodeURIComponent(playlistId)
              const playlist = await get<{
                Id?: string
                Type?: string
                MediaType?: string
                Name?: string
              }>(`/Users/${encodeURIComponent(userId)}/Items/${encodedId}`)
              if (
                playlist.Id !== playlistId ||
                playlist.Type !== 'Playlist' ||
                // Emby leaves the media type out.
                (playlist.MediaType !== 'Audio' &&
                  !(type === 'emby-playlist' && playlist.MediaType === undefined))
              ) {
                throw new Error(`${serviceName} destination is not the expected audio playlist`)
              }
              const wanted = new Set(itemIds.map(identity))
              const kept = new Set<string>()
              const staleEntryIds: string[] = []
              const seen = new Set<string>()
              let read = 0
              let total: number | undefined
              // Bound the read before any removal so oversized playlists stay untouched.
              for (let page = 0; page < 100; page++) {
                const params = new URLSearchParams({
                  UserId: userId,
                  StartIndex: String(read),
                  Limit: '200',
                })
                const result = await get<{
                  Items?: Array<{ Id?: string; PlaylistItemId?: string }>
                  TotalRecordCount?: number
                }>(`/Playlists/${encodedId}/Items?${params}`)
                if (
                  !Number.isSafeInteger(result.TotalRecordCount) ||
                  (result.TotalRecordCount ?? -1) < 0 ||
                  !Array.isArray(result.Items) ||
                  result.Items.length > 200 ||
                  (total !== undefined && result.TotalRecordCount !== total)
                ) {
                  throw new Error(`${serviceName} returned incomplete playlist entries`)
                }
                total = result.TotalRecordCount
                for (const entry of result.Items) {
                  const entryId = entry.PlaylistItemId
                  // Newer Jellyfin reuses the track ID as the entry ID, and removing it drops
                  // every copy of that track. So tracks that stay must not be added and removed.
                  const keyedByTrack =
                    validId(entryId) &&
                    validId(entry.Id) &&
                    identity(entry.Id) === identity(entryId)
                  if (!validId(entryId) || (seen.has(entryId) && !keyedByTrack)) {
                    throw new Error(`${serviceName} returned invalid or repeated playlist entries`)
                  }
                  if (keyedByTrack && wanted.has(identity(entryId))) kept.add(identity(entryId))
                  else if (!seen.has(entryId)) staleEntryIds.push(entryId)
                  seen.add(entryId)
                }
                read += result.Items.length
                if (read === total) break
                if (read > (total ?? 0) || result.Items.length === 0 || page === 99) {
                  throw new Error(`${serviceName} returned incomplete playlist entries`)
                }
              }
              // Add before removing so a failed add leaves the old entries in place.
              await addItems(
                playlistId,
                itemIds.filter((id) => !kept.has(identity(id))),
              )
              for (let i = 0; i < staleEntryIds.length; i += PLAYLIST_WRITE_CHUNK) {
                const params = new URLSearchParams({
                  EntryIds: staleEntryIds.slice(i, i + PLAYLIST_WRITE_CHUNK).join(','),
                })
                await client.delete(`/Playlists/${encodedId}/Items?${params}`, { retries: 0 })
              }
              return success(playlistId, playlist.Name ?? '')
            } catch (error) {
              if (error instanceof HttpError) {
                return failure(
                  new Error(`${serviceName} API ${error.status}: ${error.body}`),
                  playlistId,
                )
              }
              return failure(error, playlistId)
            }
          },
          async readBackTrackCount(playlistId) {
            if (!validId(playlistId)) throw new Error('Invalid playlist ID')
            const params = new URLSearchParams({ UserId: userId, StartIndex: '0', Limit: '1' })
            const result = await get<{ TotalRecordCount?: number }>(
              `/Playlists/${encodeURIComponent(playlistId)}/Items?${params}`,
            )
            if (!Number.isSafeInteger(result.TotalRecordCount))
              throw new Error(`${serviceName} did not return the playlist track count`)
            return result.TotalRecordCount as number
          },
        }
      } catch (error) {
        rethrowProviderError(error)
      }
    },

    async testConnection(): Promise<ServiceTestResult> {
      try {
        const info = await get<{ ServerName: string; Version: string }>('/System/Info')
        await resolveUserId()
        return {
          success: true,
          message: `Connected to ${serviceName} "${info.ServerName}" v${info.Version}`,
          details: { serverName: info.ServerName, version: info.Version },
        }
      } catch (error) {
        return { success: false, message: errMsg(error) }
      }
    },
  }
}
