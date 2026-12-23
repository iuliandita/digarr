import type { NamedArtist } from '@/core/clients/music-assistant'
import { normalizeExactName } from '@/core/text/exact-name'
import { type AutoApproveConfig, type AutoApproveDeps, autoApprove } from './auto-approve'

/**
 * Names alone can point at a different artist, so a known MusicBrainz ID has to match,
 * and a name shared by several pending artists is skipped.
 */
export async function approveFavorited(
  favorites: NamedArtist[],
  monitorOption: AutoApproveConfig['monitorOption'],
  deps: AutoApproveDeps,
  signal?: AbortSignal,
): Promise<{ approved: number; failed: number }> {
  const favoriteMbids = groupMbids(favorites)
  if (favoriteMbids.size === 0) return { approved: 0, failed: 0 }
  const pending = ((await deps.getPendingRecommendations?.()) ?? []).filter(
    (r) => r.kind !== 'album',
  )
  const pendingMbids = groupMbids(pending.map((r) => r.artist))
  const matched = pending.filter(({ artist }) => {
    const name = normalizeExactName(artist.name)
    const known = favoriteMbids.get(name)
    if (!known) return false
    return known.size > 0
      ? known.has(artist.mbid.toLowerCase())
      : pendingMbids.get(name)?.size === 1
  })
  return autoApprove(
    0,
    { threshold: 0, monitorOption },
    { ...deps, getRecommendationsByBatch: async () => matched },
    signal,
  )
}

function groupMbids(artists: NamedArtist[]): Map<string, Set<string>> {
  const groups = new Map<string, Set<string>>()
  for (const { name, mbid } of artists) {
    const key = normalizeExactName(name)
    const mbids = groups.get(key) ?? new Set<string>()
    if (mbid) mbids.add(mbid.toLowerCase())
    groups.set(key, mbids)
  }
  return groups
}
