import { createMusicAssistantClient } from '@/core/clients/music-assistant'
import type { DiscoverySource } from './types'

const ARTIST_WEIGHT = 1
const ALBUM_WEIGHT = 0.6
const TRACK_WEIGHT = 0.3
const EXTRA_TRACK_WEIGHT = 0.1
const TRACKS_MAX = 0.5

const COMPILATION_ARTISTS = new Set(['various artists', 'va'])

/**
 * Music Assistant favourites as taste seeds. A favourite artist counts most, then an
 * artist with a favourite album, then one with favourite tracks (more tracks count a
 * bit more, but never as much as an album).
 */
export function createMusicAssistantSource(
  url: string,
  token: string,
  options?: { skipTlsVerify?: boolean; skipLocalFiles?: boolean },
): DiscoverySource {
  const client = createMusicAssistantClient(url, token, options)

  return {
    id: 'music-assistant',
    name: 'Music Assistant',
    capabilities: ['topArtists'],

    async getTopArtists(limit) {
      const favorites = await client.getFavorites()
      const byName = new Map<
        string,
        { name: string; artist: boolean; albums: number; tracks: number }
      >()
      const entry = (name: string) => {
        const key = name.trim().toLowerCase()
        const found = byName.get(key) ?? { name: name.trim(), artist: false, albums: 0, tracks: 0 }
        byName.set(key, found)
        return found
      }
      for (const name of favorites.artists) entry(name).artist = true
      for (const name of favorites.albumArtists) entry(name).albums += 1
      for (const name of favorites.trackArtists) entry(name).tracks += 1

      const scored = [...byName.entries()]
        .filter(([key]) => key !== '' && !COMPILATION_ARTISTS.has(key))
        .map(([, e]) => {
          const tracks = e.tracks
            ? Math.min(TRACKS_MAX, TRACK_WEIGHT + EXTRA_TRACK_WEIGHT * (e.tracks - 1))
            : 0
          const score = e.artist ? ARTIST_WEIGHT : e.albums ? ALBUM_WEIGHT : tracks
          return {
            name: e.name,
            playCount: Number(e.artist) + e.albums + e.tracks,
            preferenceScore: score,
            preferenceBasis: 'source-weight' as const,
            source: 'music-assistant',
          }
        })
        .sort((a, b) => b.preferenceScore - a.preferenceScore || a.name.localeCompare(b.name))
      return typeof limit === 'number' ? scored.slice(0, limit) : scored
    },

    async getSimilarArtists() {
      return []
    },

    testConnection() {
      return client.testConnection()
    },
  }
}
