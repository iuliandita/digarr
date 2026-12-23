import type { createMusicAssistantClient } from '@/core/clients/music-assistant'
import { errMsg } from '@/core/validation'
import type { LibraryAlbum, LibraryArtist, LibrarySource } from './types'

type MusicAssistantClient = ReturnType<typeof createMusicAssistantClient>

/**
 * Wraps the Music Assistant client as a LibrarySource: every artist in the MA
 * library (local files and streaming providers together) counts as "already owned",
 * so recommendations skip them. MBIDs are only present when MA has matched the
 * artist (musicbrainz_artistid), hence mbidQuality 'low': the reconciler name-matches
 * against MusicBrainz and anchors against Lidarr/Jellyfin rows.
 *
 * Music Assistant is per-user (each Digarr user can point to their own server).
 */
export function createMusicAssistantLibrarySource(
  client: MusicAssistantClient,
  userId: number,
): LibrarySource {
  let albumsCache: ReturnType<MusicAssistantClient['getAllAlbums']> | undefined

  function albums() {
    albumsCache ??= client.getAllAlbums()
    return albumsCache
  }

  return {
    id: 'music-assistant',
    name: 'Music Assistant',
    capabilities: ['listArtists', 'listAlbums'],
    userId,
    mbidQuality: 'low',

    async listArtists(): Promise<LibraryArtist[]> {
      const artists = await client.getAllArtists()
      const titlesByArtist = new Map<string, Set<string>>()
      try {
        for (const album of await albums()) {
          for (const artistId of album.artistIds) {
            const titles = titlesByArtist.get(artistId) ?? new Set<string>()
            titles.add(album.title)
            titlesByArtist.set(artistId, titles)
          }
        }
      } catch (err) {
        console.warn(`[library-music-assistant] Album hints unavailable: ${errMsg(err)}`)
      }
      return artists.map((a) => ({
        sourceArtistId: a.id,
        name: a.name,
        mbid: a.mbid,
        knownAlbumTitles: [...(titlesByArtist.get(a.id) ?? [])],
      }))
    },

    async listAlbums(sourceArtistId): Promise<LibraryAlbum[]> {
      return (await albums())
        .filter((al) => al.artistIds.includes(sourceArtistId))
        .map((al) => ({
          sourceAlbumId: al.id,
          sourceArtistId,
          title: al.title,
          mbid: undefined,
          releaseYear: al.releaseYear,
          primaryType: 'Album' as const,
        }))
    },

    testConnection() {
      return client.testConnection()
    },
  }
}
