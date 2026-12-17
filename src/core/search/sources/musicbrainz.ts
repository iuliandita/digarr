import type { SearchResult, SearchSource } from '@/core/search/multi-source'
import { rankSearchMatches } from '@/core/search/relevance'

type MBTag = { name: string; count: number }

type MBSearchResult = {
  artists: Array<{
    id: string
    name: string
    disambiguation?: string
    tags?: MBTag[]
    score: number
  }>
}

const MAX_GENRES = 10

/** Positive-vote tags by votes, cutting the long tail below 10% of the top tag. */
export function selectMusicBrainzGenres(tags: MBTag[]): string[] {
  const voted = tags.filter((t) => t.count > 0).sort((a, b) => b.count - a.count)
  const topCount = voted[0]?.count ?? 0
  const minCount = Math.max(1, Math.ceil(topCount * 0.1))
  return voted
    .filter((t) => t.count >= minCount)
    .slice(0, MAX_GENRES)
    .map((t) => t.name)
}

export function createMusicBrainzSearchSource(mbClient: {
  searchArtist(query: string): Promise<unknown>
}): SearchSource {
  return {
    id: 'musicbrainz',
    name: 'MusicBrainz',
    available: true,

    async search(query: string, limit: number): Promise<SearchResult[]> {
      const raw = await mbClient.searchArtist(query)
      const data = raw as MBSearchResult
      const artists = rankSearchMatches(data.artists ?? [], query, {
        limit,
        maxResults: Math.min(limit, 8),
        minScore: query.trim().length >= 4 ? 0.55 : 0.42,
        fallbackResults: 4,
        getName: (artist) => artist.name,
        getTieBreaker: (artist) => artist.score,
        getBaseScore: (artist) => artist.score / 100,
        baseScoreWeight: 0.2,
      })
      return artists.map((artist) => {
        const tagVotes = (artist.tags ?? []).reduce((sum, t) => sum + Math.max(0, t.count), 0)
        return {
          name: artist.name,
          mbid: artist.id,
          ...(artist.disambiguation ? { disambiguation: artist.disambiguation } : {}),
          images: [],
          genres: selectMusicBrainzGenres(artist.tags ?? []),
          ...(tagVotes > 0 ? { mbTagVotes: tagVotes } : {}),
          sourceId: 'musicbrainz',
          sourceUrl: `https://musicbrainz.org/artist/${artist.id}`,
          externalId: artist.id,
        }
      })
    },
  }
}
