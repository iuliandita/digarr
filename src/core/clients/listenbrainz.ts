import PQueue from 'p-queue'
import type { ListeningActivityEntry } from '@/core/plugins/types'
import type { ServiceTestResult } from '@/core/types'
import { errMsg } from '@/core/validation'
import { createHttpClient, HttpError } from './http'

const BASE_URL = 'https://api.listenbrainz.org'

// Shared by all clients because ListenBrainz limits per caller: 30 requests per 10 seconds, and
// its gateway also rejects bursts. Two per second leaves room for history and stats requests.
const artistRadioQueue = new PQueue({ concurrency: 2, interval: 1000, intervalCap: 2 })

export type ListenBrainzRange =
  'week' | 'month' | 'year' | 'this_week' | 'this_month' | 'this_year' | 'all_time'

export type TopArtist = {
  name: string
  mbid?: string
  playCount: number
  source: 'listenbrainz'
}

export type PagedTopArtists = {
  artists: TopArtist[]
  totalCount: number
}

export type RecentListen = {
  artist: string
  track: string
  listenedAt: number
  artistMbid?: string
  recordingMbid?: string
  /** LB's own mapping; can differ from a stale or redirected MBID the scrobbler submitted. */
  mappedRecordingMbid?: string
  releaseName?: string
}

export type SimilarArtist = {
  name: string
  mbid: string
  score: number
}

export type RadioMode = 'easy' | 'medium' | 'hard'

export type RadioArtist = {
  name: string
  mbid: string
  score: number
}

// Raw LB response shapes
type LbTopArtistsResponse = {
  payload: {
    artists: Array<{
      artist_name: string
      artist_mbid: string
      listen_count: number
    }>
    total_artist_count?: number
    count?: number
  }
}

type LbListensResponse = {
  payload: {
    listens: Array<{
      listened_at: number
      track_metadata: {
        artist_name: string
        track_name: string
        release_name?: string
        additional_info?: {
          artist_mbids?: string[]
          recording_mbid?: string
        }
        mbid_mapping?: {
          recording_mbid?: string
          artist_mbids?: string[]
        }
      }
    }>
  }
}

type LbListenCountResponse = {
  payload: { count: number }
}

type LbListeningActivityResponse = {
  payload: {
    listening_activity: ListeningActivityEntry[]
  }
}

type LbRadioRecording = {
  recording_mbid: string
  similar_artist_mbid: string
  similar_artist_name: string
  total_listen_count: number
}

type LbRadioResponse = Record<string, LbRadioRecording[]>

type LbSimilarUser = {
  user_name: string
  similarity: number
}

type LbSimilarUsersResponse = {
  payload: LbSimilarUser[]
}

export type SimilarUser = {
  username: string
  similarity: number
}

export type TagRadioInput = {
  tag: string
  weight: number
}

export type TagRadioRecording = {
  recordingMbid: string
  percent: number
  source: string
  tagCount: number
}

// Raw LB tag radio response shape
type LbTagRadioRecording = {
  recording_mbid: string
  percent: number
  source: string
  tag_count: number
}

function buildTagExpression(tags: TagRadioInput[]): string {
  if (tags.length === 1) return tags[0]?.tag ?? ''
  return tags.map((t) => `(${t.tag}):${t.weight}`).join(':')
}

function extractRadioArtists(res: LbRadioResponse, excludeMbid?: string): RadioArtist[] {
  const seen = new Set<string>()
  const artists: RadioArtist[] = []
  let position = 0
  for (const recordings of Object.values(res)) {
    for (const rec of recordings) {
      if (excludeMbid && rec.similar_artist_mbid === excludeMbid) continue
      if (seen.has(rec.similar_artist_mbid)) continue
      seen.add(rec.similar_artist_mbid)
      position++
      artists.push({
        name: rec.similar_artist_name,
        mbid: rec.similar_artist_mbid,
        // Position-based decay: ~0.97 for first result, floors at 0.3 (reached at position 24)
        score: Math.max(0.3, 1 - position * 0.03),
      })
    }
  }
  return artists
}

/** Artist radio needs no account: without a token the requests are sent unauthenticated. */
export function createListenBrainzClient(username: string, token?: string) {
  const http = createHttpClient({
    baseUrl: BASE_URL,
    headers: token ? { Authorization: `Token ${token}` } : {},
  })

  async function fetchArtistRadio(mbid: string, params: URLSearchParams): Promise<LbRadioResponse> {
    const lookup = () =>
      artistRadioQueue.add(() =>
        http.get<LbRadioResponse>(`/1/lb-radio/artist/${encodeURIComponent(mbid)}?${params}`),
      )
    try {
      return await lookup()
    } catch (err) {
      // ListenBrainz occasionally answers 200 with a body that is not JSON; a repeat works.
      if (err instanceof HttpError && err.status === 200) return lookup()
      throw err
    }
  }

  async function getArtistStats(path: string): Promise<LbTopArtistsResponse> {
    try {
      return await http.get<LbTopArtistsResponse>(path)
    } catch (err) {
      if (err instanceof HttpError && err.status === 204) {
        return { payload: { artists: [], total_artist_count: 0 } }
      }
      throw err
    }
  }

  async function getTopArtists(range: ListenBrainzRange): Promise<TopArtist[]> {
    const res = await getArtistStats(
      `/1/stats/user/${encodeURIComponent(username)}/artists?range=${range}`,
    )
    return res.payload.artists.map((a) => ({
      name: a.artist_name,
      mbid: a.artist_mbid || undefined,
      playCount: a.listen_count,
      source: 'listenbrainz' as const,
    }))
  }

  async function getTopArtistsPaged(
    range: ListenBrainzRange,
    options: { offset?: number; count?: number } = {},
  ): Promise<PagedTopArtists> {
    const params = new URLSearchParams({ range })
    if (options.offset != null) params.set('offset', String(options.offset))
    if (options.count != null) params.set('count', String(options.count))
    const res = await getArtistStats(
      `/1/stats/user/${encodeURIComponent(username)}/artists?${params.toString()}`,
    )
    return {
      artists: res.payload.artists.map((a) => ({
        name: a.artist_name,
        mbid: a.artist_mbid || undefined,
        playCount: a.listen_count,
        source: 'listenbrainz' as const,
      })),
      totalCount: res.payload.total_artist_count ?? res.payload.artists.length,
    }
  }

  async function getListens(count = 20, options: { maxTs?: number } = {}): Promise<RecentListen[]> {
    const params = new URLSearchParams({ count: String(count) })
    if (options.maxTs != null) params.set('max_ts', String(options.maxTs))
    const res = await http.get<LbListensResponse>(
      `/1/user/${encodeURIComponent(username)}/listens?${params.toString()}`,
    )
    return res.payload.listens.map((l) => {
      const info = l.track_metadata.additional_info
      const mapping = l.track_metadata.mbid_mapping
      return {
        artist: l.track_metadata.artist_name,
        track: l.track_metadata.track_name,
        listenedAt: l.listened_at,
        artistMbid: info?.artist_mbids?.[0] ?? mapping?.artist_mbids?.[0],
        recordingMbid: info?.recording_mbid ?? mapping?.recording_mbid,
        mappedRecordingMbid: mapping?.recording_mbid,
        releaseName: l.track_metadata.release_name,
      }
    })
  }

  async function getListenCount(): Promise<number> {
    const res = await http.get<LbListenCountResponse>(
      `/1/user/${encodeURIComponent(username)}/listen-count`,
    )
    return res.payload.count
  }

  async function getListeningActivity(): Promise<ListeningActivityEntry[]> {
    const res = await http.get<LbListeningActivityResponse>(
      `/1/stats/user/${encodeURIComponent(username)}/listening-activity?range=month`,
    )
    return res.payload.listening_activity
  }

  async function getSimilarArtists(mbid: string): Promise<SimilarArtist[]> {
    const params = new URLSearchParams({
      mode: 'easy',
      max_similar_artists: '25',
      max_recordings_per_artist: '1',
      pop_begin: '0',
      pop_end: '100',
    })
    const res = await fetchArtistRadio(mbid, params)
    // Each key is an artist MBID containing recordings from that similar artist.
    // Deduplicate by MBID and filter out the seed artist.
    const seen = new Set<string>()
    const artists: SimilarArtist[] = []
    for (const recordings of Object.values(res)) {
      for (const rec of recordings) {
        if (rec.similar_artist_mbid === mbid) continue
        if (seen.has(rec.similar_artist_mbid)) continue
        seen.add(rec.similar_artist_mbid)
        artists.push({
          name: rec.similar_artist_name,
          mbid: rec.similar_artist_mbid,
          score: 0.7,
        })
      }
    }
    return artists
  }

  async function getArtistRadio(mbid: string, mode: RadioMode = 'medium'): Promise<RadioArtist[]> {
    const params = new URLSearchParams({
      mode,
      max_similar_artists: '25',
      max_recordings_per_artist: '2',
      pop_begin: '0',
      pop_end: '100',
    })
    const res = await fetchArtistRadio(mbid, params)
    return extractRadioArtists(res, mbid)
  }

  // No direct user radio endpoint exists in the LB API. Instead, get the
  // user's top artist and run artist radio seeded from it.
  async function getUserRadio(
    targetUsername: string,
    mode: RadioMode = 'medium',
  ): Promise<RadioArtist[]> {
    const topArtists = await getTopArtistsForUser(targetUsername, 'month')
    const seed = topArtists.find((a) => a.mbid)
    if (!seed?.mbid) return []
    return getArtistRadio(seed.mbid, mode)
  }

  async function getSimilarUsers(): Promise<SimilarUser[]> {
    const res = await http.get<LbSimilarUsersResponse>(
      `/1/user/${encodeURIComponent(username)}/similar-users`,
    )
    return (res.payload ?? []).map((u) => ({
      username: u.user_name,
      similarity: u.similarity,
    }))
  }

  async function getTopArtistsForUser(
    targetUsername: string,
    range: ListenBrainzRange,
  ): Promise<TopArtist[]> {
    const res = await getArtistStats(
      `/1/stats/user/${encodeURIComponent(targetUsername)}/artists?range=${range}`,
    )
    return res.payload.artists.map((a) => ({
      name: a.artist_name,
      mbid: a.artist_mbid || undefined,
      playCount: a.listen_count,
      source: 'listenbrainz' as const,
    }))
  }

  async function getTagRadio(
    tags: TagRadioInput[],
    options?: { count?: number; popBegin?: number; popEnd?: number },
  ): Promise<TagRadioRecording[]> {
    const params = new URLSearchParams({
      tag: buildTagExpression(tags),
      count: String(options?.count ?? 25),
      pop_begin: String(options?.popBegin ?? 0),
      pop_end: String(options?.popEnd ?? 100),
    })
    const res = await http.get<LbTagRadioRecording[]>(`/1/lb-radio/tags?${params.toString()}`)
    return (res ?? []).map((r) => ({
      recordingMbid: r.recording_mbid,
      percent: r.percent,
      source: r.source,
      tagCount: r.tag_count,
    }))
  }

  async function testConnection(): Promise<ServiceTestResult> {
    try {
      const count = await getListenCount()
      return {
        success: true,
        message: `Connected to ListenBrainz - ${count} listens for ${username}`,
        details: { listenCount: count },
      }
    } catch (err: unknown) {
      return { success: false, message: errMsg(err) }
    }
  }

  return {
    getTopArtists,
    getTopArtistsPaged,
    getListens,
    getListenCount,
    getListeningActivity,
    getSimilarArtists,
    getArtistRadio,
    getUserRadio,
    getSimilarUsers,
    getTopArtistsForUser,
    getTagRadio,
    testConnection,
  }
}
