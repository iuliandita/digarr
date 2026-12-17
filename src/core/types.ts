import type { SupportedLocale } from '@/core/i18n/locales'
import type { ReleaseGroupTypes } from '@/core/targets/lidarr-metadata-profile'

export type LibraryTrack = {
  name: string
  artist: string
  path: string
  duration?: number
}

export type GenreSource = 'native' | 'library' | 'artist-cache'

export type GenreCoverage = {
  coveredArtists: number
  pendingArtists: number
  totalArtists: number
}

export type TasteProfile = {
  topArtists: Array<{
    name: string
    mbid?: string
    /** MusicBrainz disambiguation; when set, the prompt row also carries the mbid. */
    disambiguation?: string
    playCount: number
    tasteWeight?: number
    preferenceBasis?: 'rank' | 'membership' | 'source-weight'
    source: string
    genres?: string[]
    genreSource?: GenreSource
  }>
  topGenres: Array<{ name: string; weight: number }>
  genreCoverage?: GenreCoverage
  listeningPatterns: {
    totalListens: number
    recentTrend: 'increasing' | 'stable' | 'decreasing'
  }
  responseLocale?: SupportedLocale
  promptLocale?: SupportedLocale | null
  _rawPrompt?: string
}

export type AiRecommendation = {
  artistName: string
  reasoning: string
  confidence: number
  genres: string[]
  suggestedAlbum?: string
}

export type DiscoveredArtist = {
  name: string
  mbid?: string
  similarityScore: number
  aiReasoning?: string
  suggestedAlbum?: string
  genres?: string[]
  source: string
  sourceUrl?: string
  /** Release-group MBID when this discovery is an album candidate (release-radar). */
  releaseGroupMbid?: string
  /** ISO release date (firstReleaseDate) for album candidates; feeds recency. */
  releaseDate?: string
  releaseGroupTypes?: ReleaseGroupTypes
  /** MusicBrainz recording MBID when the source recommended a specific track. */
  recordingMbid?: string
  recordingTitle?: string
}

/** A source-recommended recording. Provider IDs (Spotify URI, Deezer id) never go here. */
export type SuggestedRecording = { mbid: string; title?: string }

export type ResolvedArtist = {
  mbid: string
  name: string
  disambiguation?: string
  tags: string[]
  genres: string[]
  imageUrl?: string
  logoUrl?: string
  imageFailed?: boolean
  streamingUrls: Record<string, string>
  suggestedAlbum?: { releaseGroupId?: string; title: string; type?: string }
  suggestedRecording?: SuggestedRecording
  discoveries: DiscoveredArtist[]
  beginYear?: number
  endYear?: number
  /** 'album' when this resolves to a first-class album recommendation. */
  kind?: 'artist' | 'album'
  /** Release-group MBID for album-kind; feeds the filter-stage album dedup/block. */
  releaseGroupMbid?: string
  /** ISO release date for album-kind; feeds the recency signal. */
  releaseDate?: string
  /** MusicBrainz types for album-kind; lets the filter drop albums Lidarr cannot add. */
  releaseGroupTypes?: ReleaseGroupTypes
}

export type ScoredArtist = ResolvedArtist & {
  score: number
  sourceScores: Record<string, number>
  aiReasoning?: string
}

export type PipelineStage =
  'collect' | 'analyze' | 'discover' | 'resolve' | 'score' | 'filter' | 'store' | 'complete'

export type PipelineProgress = {
  stage: PipelineStage
  current?: number
  total?: number
  message?: string
}

export type ServiceTestResult = {
  success: boolean
  message: string
  details?: Record<string, unknown>
}
