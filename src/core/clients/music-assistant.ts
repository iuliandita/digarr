import type { ServiceTestResult } from '@/core/types'
import { errMsg, redactSecrets } from '@/core/validation'
import { createHttpClient, HttpError } from './http'
import { mediaServerTargetPolicy } from './media-server-policy'
import { createMediaServerQueue } from './media-server-queue'

export type MusicAssistantArtist = {
  id: string
  name: string
  mbid?: string
}

export type MusicAssistantAlbum = {
  id: string
  title: string
  artistIds: string[]
  releaseYear?: number
}

type RawMappings = { provider_mappings?: Array<{ provider_domain?: string }> }

type RawArtist = RawMappings & {
  item_id?: string | number
  name?: string
  external_ids?: Array<[string, string]>
}

export type NamedArtist = { name: string; mbid?: string; libraryId?: string }

export type MusicAssistantFavorites = {
  artists: NamedArtist[]
  /** Primary artists, one entry per favorite album or track. */
  albumArtists: NamedArtist[]
  trackArtists: NamedArtist[]
}

type RawTrack = RawMappings & Pick<RawAlbum, 'artists'>

type RawAlbum = RawMappings & {
  item_id?: string | number
  name?: string
  year?: number | null
  artists?: Array<{ item_id?: string | number; name?: string }>
}

const PAGE_SIZE = 500
const MAX_PAGES = 200

function mbidOf(ids: RawArtist['external_ids']): string | undefined {
  const hit = ids?.find(([type]) => type === 'musicbrainz_artistid')
  return hit?.[1] ? hit[1].toLowerCase() : undefined
}

function toNamedArtists(rows: RawArtist[]): NamedArtist[] {
  return rows.flatMap((row) => {
    if (!row.name) return []
    const mbid = mbidOf(row.external_ids)
    return [{ name: row.name, ...(mbid ? { mbid } : {}) }]
  })
}

function isLocalOnly({ provider_mappings: mappings = [] }: RawMappings): boolean {
  return mappings.length > 0 && mappings.every((m) => m.provider_domain?.startsWith('filesystem'))
}

/**
 * Music Assistant exposes its commands as JSON over `POST /api`: `{ command, args }`.
 * Read-only use: library listing, favorites, similar artists and a connection test.
 */
export function createMusicAssistantClient(
  url: string,
  token: string,
  options?: { skipTlsVerify?: boolean; skipLocalFiles?: boolean },
) {
  const http = createHttpClient({
    baseUrl: url.replace(/\/+$/, ''),
    skipTlsVerify: options?.skipTlsVerify,
    targetPolicy: mediaServerTargetPolicy(),
    timeout: 30_000,
    headers: { Authorization: `Bearer ${token}` },
  })
  const queue = createMediaServerQueue()
  // A scan queues dozens of lookups; once the server stops answering, the rest fail at once
  // instead of each waiting for its own timeout.
  let unreachable: Error | undefined

  function redact(error: unknown): string {
    let message = redactSecrets(errMsg(error))
    if (token) message = message.replaceAll(token, '[REDACTED]')
    return message
  }

  async function command<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    try {
      return (await queue.add(() => {
        if (unreachable) throw unreachable
        return http.post<T>('/api', { command: name, args })
      })) as T
    } catch (error) {
      if (error instanceof HttpError) {
        throw new Error(`Music Assistant HTTP ${error.status}: ${redact(error.body)}`)
      }
      unreachable ??= new Error(redact(error))
      throw unreachable
    }
  }

  /**
   * Reads every page of a listing. A response that is not an array, or a library larger than
   * the page cap, throws: returning a partial list would make library sync think the user
   * owns less than they do, and the previous snapshot should be kept instead.
   */
  async function pageAll<T>(name: string, extra: Record<string, unknown> = {}): Promise<T[]> {
    const all: T[] = []
    for (let page = 0; page < MAX_PAGES; page++) {
      const rows = await command<T[]>(name, {
        ...extra,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      })
      if (!Array.isArray(rows)) {
        throw new Error(`Music Assistant returned an unexpected response for ${name}`)
      }
      all.push(...rows)
      if (rows.length < PAGE_SIZE) return all
    }
    throw new Error(
      `Music Assistant ${name} has more than ${MAX_PAGES * PAGE_SIZE} items; refusing a partial list`,
    )
  }

  async function libraryRows<T extends RawMappings>(
    name: string,
    extra: Record<string, unknown> = {},
  ): Promise<T[]> {
    const rows = await pageAll<T>(name, extra)
    return options?.skipLocalFiles ? rows.filter((row) => !isLocalOnly(row)) : rows
  }

  async function getAllArtists(): Promise<MusicAssistantArtist[]> {
    // Listings return slim summary rows by default, without `external_ids`; the MusicBrainz id
    // only comes with the full rows. Servers that do not know `summary` ignore it.
    const rows = await libraryRows<RawArtist>('music/artists/library_items', { summary: false })
    return rows
      .filter((a) => a.item_id != null && a.name)
      .map((a) => ({
        id: String(a.item_id),
        name: a.name as string,
        ...(mbidOf(a.external_ids) ? { mbid: mbidOf(a.external_ids) } : {}),
      }))
  }

  async function getAllAlbums(): Promise<MusicAssistantAlbum[]> {
    const rows = await libraryRows<RawAlbum>('music/albums/library_items')
    return rows
      .filter((a) => a.item_id != null && a.name)
      .map((a) => ({
        id: String(a.item_id),
        title: a.name as string,
        artistIds: (a.artists ?? []).flatMap((x) => (x.item_id != null ? [String(x.item_id)] : [])),
        ...(a.year ? { releaseYear: a.year } : {}),
      }))
  }

  async function getFavorites(): Promise<MusicAssistantFavorites> {
    const favorite = { favorite: true }
    const artists = await libraryRows<RawArtist>('music/artists/library_items', {
      ...favorite,
      summary: false,
    })
    const albums = await libraryRows<RawAlbum>('music/albums/library_items', favorite)
    const tracks = await libraryRows<RawTrack>('music/tracks/library_items', favorite)
    const primary = (rows: Array<RawAlbum | RawTrack>) =>
      rows.flatMap(({ artists: [artist] = [] }) =>
        artist?.name
          ? [
              {
                name: artist.name,
                ...(artist.item_id != null ? { libraryId: String(artist.item_id) } : {}),
              },
            ]
          : [],
      )
    return {
      artists: toNamedArtists(artists),
      albumArtists: primary(albums),
      trackArtists: primary(tracks),
    }
  }

  async function getLibraryArtistMbid(libraryId: string): Promise<string | undefined> {
    const artist = await command<RawArtist | null>('music/artists/get', {
      item_id: libraryId,
      provider_instance_id_or_domain: 'library',
    })
    return mbidOf(artist?.external_ids)
  }

  /** Best match first. */
  async function getSimilarArtists(artistName: string): Promise<NamedArtist[]> {
    const found = await command<{ artists?: Array<RawArtist & { provider?: string }> }>(
      'music/search',
      { search_query: artistName, media_types: ['artist'], limit: 5 },
    )
    const wanted = artistName.trim().toLowerCase()
    const match = found.artists?.find((a) => a.name?.trim().toLowerCase() === wanted)
    if (match?.item_id == null || !match.provider) return []
    const similar = await command<RawArtist[]>('music/artists/similar_artists', {
      item_id: String(match.item_id),
      provider_instance_id_or_domain: match.provider,
    })
    return Array.isArray(similar) ? toNamedArtists(similar) : []
  }

  async function testConnection(): Promise<ServiceTestResult> {
    try {
      const info = await command<{ server_version?: string; schema_version?: number }>('info')
      if (!info || typeof info !== 'object' || !info.server_version) {
        return { success: false, message: 'Not a Music Assistant server' }
      }
      return {
        success: true,
        message: `Connected to Music Assistant ${info.server_version}`,
        details: { version: info.server_version },
      }
    } catch (e: unknown) {
      return { success: false, message: errMsg(e) }
    }
  }

  return {
    getAllArtists,
    getAllAlbums,
    getFavorites,
    getLibraryArtistMbid,
    getSimilarArtists,
    testConnection,
  }
}
