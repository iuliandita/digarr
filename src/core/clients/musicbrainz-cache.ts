export type MusicBrainzCacheKind =
  | 'artist'
  | 'artist-relations'
  | 'artist-search'
  | 'release-groups'
  | 'recordings'

export type MusicBrainzCacheEntry = { status: 200; body: unknown } | { status: 404; body: null }
export type MusicBrainzCacheHit = MusicBrainzCacheEntry & { fetchedAt: number; expiresAt: number }

export type MusicBrainzCacheStore = {
  get(key: string): Promise<MusicBrainzCacheHit | null>
  set(key: string, kind: MusicBrainzCacheKind, entry: MusicBrainzCacheEntry): Promise<void>
}

const DAY_MS = 24 * 60 * 60 * 1000

// Two clocks per entry. The TTL below is how long a stored row may still be served; the
// release-group freshness window is how old a served catalog can be before callers that
// need current data queue a refresh. Stale-but-unexpired catalogs keep serving meanwhile.
export const RELEASE_GROUP_FRESH_MS = DAY_MS

export const MUSICBRAINZ_CACHE_TTL_MS: Record<MusicBrainzCacheKind, number> = {
  artist: 30 * DAY_MS,
  'artist-relations': 30 * DAY_MS,
  'artist-search': 3 * DAY_MS,
  'release-groups': 30 * DAY_MS,
  recordings: 30 * DAY_MS,
}

export const MUSICBRAINZ_NOT_FOUND_TTL_MS = DAY_MS

const noopMusicBrainzCacheStore: MusicBrainzCacheStore = {
  get: async () => null,
  set: async () => {},
}

let activeStore: MusicBrainzCacheStore = noopMusicBrainzCacheStore

export function setMusicBrainzCacheStore(store: MusicBrainzCacheStore): void {
  activeStore = store
}

export function getMusicBrainzCacheStore(): MusicBrainzCacheStore {
  return activeStore
}
