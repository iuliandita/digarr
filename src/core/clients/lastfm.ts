import PQueue from 'p-queue'
import type { DiscoveredArtist, ServiceTestResult } from '@/core/types'
import { errMsg } from '@/core/validation'
import { createHttpClient, HttpError } from './http'

const BASE_URL = 'https://ws.audioscrobbler.com/2.0/'

export type LastFmPeriod = '7day' | '1month' | '3month' | '6month' | '12month' | 'overall'

export type LastFmTopArtist = {
  name: string
  mbid?: string
  playCount: number
  source: 'lastfm'
}

export type LastFmRecentTrack = {
  artist: { '#text': string; mbid?: string }
  name: string
  album?: { '#text': string }
  image?: Array<{ '#text': string; size: string }>
  date?: { uts: string; '#text': string }
  '@attr'?: { nowplaying?: string }
  mbid?: string
}

export type LastFmPagedTopArtists = {
  artists: LastFmTopArtist[]
  totalCount: number
}

// Raw Last.fm response shapes
type LfmSimilarArtistsResponse = {
  similarartists: {
    artist: Array<{ name: string; match: string; mbid: string }>
  }
}

type LfmArtistInfoResponse = {
  artist?: { mbid?: string }
}

type LfmTopArtistsResponse = {
  topartists: {
    artist: Array<{ name: string; mbid: string; playcount: string }>
    '@attr'?: { total?: string; totalPages?: string; page?: string; perPage?: string }
  }
}

type LfmRecentTracksResponse = {
  recenttracks: {
    track: LastFmRecentTrack[]
  }
}

type LfmTagTopArtistsResponse = {
  topartists: {
    artist: Array<{ name: string; mbid?: string; listeners?: string }>
  }
}

type LfmChartTopArtistsResponse = {
  artists: {
    artist: Array<{ name: string; mbid: string }>
  }
}

type LfmGeoTopArtistsResponse = {
  topartists: {
    artist: Array<{ name: string; mbid: string }>
  }
}

export type LastFmChartArtist = {
  name: string
  mbid?: string
}

export type LastFmTopAlbum = {
  title: string
  popularity: number
  mbid?: string
}

type LfmArtistTopAlbumsResponse = {
  topalbums?: {
    album?: Array<{ name: string; playcount?: string | number; mbid?: string }>
  }
}

type LfmArtistTopTagsResponse = {
  toptags?: {
    tag?: Array<{ name: string; count?: string | number }>
  }
}

// Last.fm error 6: "The artist you supplied could not be found".
const LASTFM_INVALID_ARTIST = 6
// Since 2026-12-01 read methods reject keys whose owner has no Last.fm Pro subscription.
const LASTFM_PRO_REQUIRED = 33

class LastFmApiError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
    this.name = 'LastFmApiError'
  }
}

/** A Last.fm `{error, message}` body as an error; null when `error` is not an integer code. */
function apiError(body: unknown, httpStatus?: number): LastFmApiError | null {
  if (!body || typeof body !== 'object' || !('error' in body)) return null
  const { error, message } = body as { error: unknown; message?: unknown }
  const code = typeof error === 'string' && /^\d+$/.test(error) ? Number(error) : error
  if (typeof code !== 'number' || !Number.isInteger(code)) return null
  if (code === LASTFM_PRO_REQUIRED) {
    return new LastFmApiError(
      code,
      'Last.fm refused this API key because its owner does not have Last.fm Pro (error 33). ListenBrainz is a free alternative and can import your Last.fm history.',
    )
  }
  const status = httpStatus === undefined ? '' : ` (HTTP ${httpStatus})`
  return new LastFmApiError(
    code,
    `Last.fm error ${code}${status}: ${typeof message === 'string' ? message : 'request failed'}`,
  )
}

export function createLastFmClient(username: string, apiKey: string) {
  const http = createHttpClient({ baseUrl: BASE_URL })

  const queue = new PQueue({ concurrency: 5, interval: 1000, intervalCap: 5 })

  function buildUrl(params: Record<string, string>): string {
    const searchParams = new URLSearchParams({ ...params, api_key: apiKey, format: 'json' })
    return `?${searchParams.toString()}`
  }

  // Last.fm reports errors as `{error, message}`, with HTTP 200 or an error status depending on the method.
  function get<T>(params: Record<string, string>): Promise<T> {
    return queue.add(async () => {
      let res: T
      try {
        res = await http.get<T>(buildUrl(params))
      } catch (err) {
        if (!(err instanceof HttpError)) throw err
        let body: unknown
        try {
          body = JSON.parse(err.body)
        } catch {
          throw err
        }
        throw apiError(body, err.status) ?? err
      }
      const error = apiError(res)
      if (error) throw error
      if (res && typeof res === 'object' && 'error' in res) {
        throw new Error(`Last.fm error ${String((res as { error: unknown }).error)}`)
      }
      return res
    }) as Promise<T>
  }

  async function getSimilarArtists(artist: string, mbid?: string): Promise<DiscoveredArtist[]> {
    const params: Record<string, string> = { method: 'artist.getSimilar', artist }
    if (mbid) params.mbid = mbid
    let res: LfmSimilarArtistsResponse
    try {
      res = await get<LfmSimilarArtistsResponse>(params)
    } catch (err) {
      // Last.fm does not know every MusicBrainz ID; retry once by name.
      if (!mbid || !(err instanceof LastFmApiError) || err.code !== LASTFM_INVALID_ARTIST) {
        throw err
      }
      res = await get<LfmSimilarArtistsResponse>({ method: 'artist.getSimilar', artist })
      // A name maps to Last.fm's most popular same-name artist; drop its neighbours.
      // A failed lookup keeps the results, as before the check existed.
      const info = await get<LfmArtistInfoResponse>({ method: 'artist.getInfo', artist }).catch(
        () => undefined,
      )
      const infoMbid = info?.artist?.mbid?.trim().toLowerCase()
      if (infoMbid && infoMbid !== mbid.trim().toLowerCase()) return []
    }
    return (res.similarartists?.artist ?? []).map((a) => ({
      name: a.name,
      mbid: a.mbid || undefined,
      similarityScore: parseFloat(a.match),
      source: 'lastfm' as const,
    }))
  }

  async function getTopArtists(period: LastFmPeriod): Promise<LastFmTopArtist[]> {
    const res = await get<LfmTopArtistsResponse>({
      method: 'user.getTopArtists',
      user: username,
      period,
    })
    return (res.topartists?.artist ?? []).map((a) => ({
      name: a.name,
      mbid: a.mbid || undefined,
      playCount: parseInt(a.playcount, 10),
      source: 'lastfm' as const,
    }))
  }

  async function getTopArtistsPaged(
    period: LastFmPeriod,
    options: { page?: number; limit?: number } = {},
  ): Promise<LastFmPagedTopArtists> {
    const params: Record<string, string> = {
      method: 'user.getTopArtists',
      user: username,
      period,
    }
    if (options.page != null) params.page = String(options.page)
    if (options.limit != null) params.limit = String(options.limit)
    const res = await get<LfmTopArtistsResponse>(params)
    const pageArtists = res.topartists?.artist ?? []
    const totalCount = parseInt(res.topartists?.['@attr']?.total ?? '0', 10)
    return {
      artists: pageArtists.map((a) => ({
        name: a.name,
        mbid: a.mbid || undefined,
        playCount: parseInt(a.playcount, 10),
        source: 'lastfm' as const,
      })),
      totalCount: Number.isFinite(totalCount) ? totalCount : pageArtists.length,
    }
  }

  async function getRecentTracks(limit = 50): Promise<LastFmRecentTrack[]> {
    const res = await get<LfmRecentTracksResponse>({
      method: 'user.getRecentTracks',
      user: username,
      limit: String(limit),
    })
    return res.recenttracks?.track ?? []
  }

  async function getTopArtistsByTag(
    tag: string,
    limit = 20,
  ): Promise<Array<{ name: string; mbid?: string; listeners: number }>> {
    const res = await get<LfmTagTopArtistsResponse>({
      method: 'tag.gettopartists',
      tag,
      limit: String(limit),
    })
    const artists = res?.topartists?.artist ?? []
    return artists.map((a) => ({
      name: a.name,
      mbid: a.mbid || undefined,
      listeners: Number(a.listeners) || 0,
    }))
  }

  async function getChartTopArtists(limit = 50, country?: string): Promise<LastFmChartArtist[]> {
    if (country) {
      const res = await get<LfmGeoTopArtistsResponse>({
        method: 'geo.gettopartists',
        country,
        limit: String(limit),
      })
      const artists = res?.topartists?.artist ?? []
      return artists.map((a) => ({
        name: a.name,
        mbid: a.mbid || undefined,
      }))
    }
    const res = await get<LfmChartTopArtistsResponse>({
      method: 'chart.gettopartists',
      limit: String(limit),
    })
    const artists = res?.artists?.artist ?? []
    return artists.map((a) => ({
      name: a.name,
      mbid: a.mbid || undefined,
    }))
  }

  async function getTopAlbumsForArtist(
    artist: string,
    mbid?: string,
    limit = 50,
  ): Promise<LastFmTopAlbum[]> {
    const params: Record<string, string> = {
      method: 'artist.getTopAlbums',
      artist,
      limit: String(limit),
    }
    if (mbid) params.mbid = mbid
    const res = await get<LfmArtistTopAlbumsResponse>(params)
    const albums = res?.topalbums?.album ?? []
    return albums.map((a) => ({
      title: a.name,
      popularity: Number(a.playcount) || 0,
      mbid: a.mbid || undefined,
    }))
  }

  async function getArtistTopTags(artist: string, mbid?: string, limit = 10): Promise<string[]> {
    const params: Record<string, string> = {
      method: 'artist.getTopTags',
      artist,
      limit: String(limit),
    }
    if (mbid) params.mbid = mbid
    const res = await get<LfmArtistTopTagsResponse>(params)
    return (res.toptags?.tag ?? [])
      .filter((tag) => Number(tag.count) > 0)
      .map((tag) => tag.name.trim())
      .filter(Boolean)
      .slice(0, limit)
  }

  async function testConnection(): Promise<ServiceTestResult> {
    try {
      const artists = await getTopArtists('7day')
      return {
        success: true,
        message: `Connected to Last.fm - ${artists.length} top artists for ${username}`,
        details: { artistCount: artists.length },
      }
    } catch (err: unknown) {
      return { success: false, message: errMsg(err) }
    }
  }

  return {
    getSimilarArtists,
    getTopArtists,
    getTopArtistsPaged,
    getTopArtistsByTag,
    getTopAlbumsForArtist,
    getArtistTopTags,
    getRecentTracks,
    getChartTopArtists,
    testConnection,
  }
}
