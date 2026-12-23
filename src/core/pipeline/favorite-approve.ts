import type { NamedArtist } from '@/core/clients/music-assistant'
import { normalizeExactName } from '@/core/text/exact-name'
import { type AutoApproveConfig, type AutoApproveDeps, autoApprove } from './auto-approve'

export type FavoriteApproveOptions = {
  monitorOption: AutoApproveConfig['monitorOption']
  blockedMbids: Set<string>
  lookupMbid: (libraryId: string) => Promise<string | undefined>
  signal?: AbortSignal
}

/**
 * Names alone can point at a different artist, so a known MusicBrainz ID has to match,
 * and a name shared by several pending artists is skipped when no ID is known.
 */
export async function approveFavorited(
  favorites: NamedArtist[],
  deps: AutoApproveDeps,
  { monitorOption, blockedMbids, lookupMbid, signal }: FavoriteApproveOptions,
): Promise<{ approved: number; failed: number }> {
  const totals = { approved: 0, failed: 0 }
  if (favorites.length === 0 || !deps.getPendingRecommendations) return totals
  const { getPendingRecommendations } = deps
  const byName = new Map<string, NamedArtist[]>()
  for (const favorite of favorites) {
    const key = normalizeExactName(favorite.name)
    byName.set(key, [...(byName.get(key) ?? []), favorite])
  }

  const pending = await getPendingRecommendations()
  const pendingMbids = new Map<string, Set<string>>()
  for (const { artist } of pending) {
    const key = normalizeExactName(artist.name)
    pendingMbids.set(key, (pendingMbids.get(key) ?? new Set()).add(artist.mbid.toLowerCase()))
  }

  const approvedMbids = new Set<string>()
  for (const [key, mbids] of pendingMbids) {
    const named = byName.get(key)
    if (!named) continue
    const known = new Set(named.flatMap((f) => (f.mbid ? [f.mbid.toLowerCase()] : [])))
    const libraryIds = new Set(named.flatMap((f) => (!f.mbid && f.libraryId ? [f.libraryId] : [])))
    for (const libraryId of libraryIds) {
      const mbid = await lookupMbid(libraryId)
      if (mbid) known.add(mbid.toLowerCase())
    }
    for (const mbid of mbids) {
      if (known.size > 0 ? known.has(mbid) : mbids.size === 1) approvedMbids.add(mbid)
    }
  }
  for (const mbid of blockedMbids) approvedMbids.delete(mbid.toLowerCase())

  for (const { id, artist } of pending) {
    if (!approvedMbids.has(artist.mbid.toLowerCase())) continue
    // Adding to Lidarr is slow; read the row again so a rejection made meanwhile stands.
    const result = await autoApprove(
      0,
      { threshold: 0, monitorOption },
      {
        ...deps,
        getRecommendationsByBatch: async () =>
          (await getPendingRecommendations()).filter((r) => r.id === id),
      },
      signal,
    )
    totals.approved += result.approved
    totals.failed += result.failed
  }
  return totals
}
