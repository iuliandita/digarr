import { type AutoApproveConfig, type AutoApproveDeps, autoApprove } from './auto-approve'

const key = (name: string) => name.trim().toLowerCase()

/**
 * Approve pending artist recommendations the user has since marked as a favourite
 * elsewhere. Goes through auto-approve, so approval policy and targets apply as
 * for any other approval; rejected recommendations are never touched.
 */
export async function approveFavorited(
  favoriteNames: string[],
  monitorOption: AutoApproveConfig['monitorOption'],
  deps: AutoApproveDeps,
  signal?: AbortSignal,
): Promise<{ approved: number; failed: number }> {
  const favorites = new Set(favoriteNames.map(key))
  const pending = favorites.size > 0 ? ((await deps.getPendingRecommendations?.()) ?? []) : []
  const matched = pending.filter((r) => r.kind !== 'album' && favorites.has(key(r.artist.name)))
  if (matched.length === 0) return { approved: 0, failed: 0 }
  return autoApprove(
    0,
    { threshold: 0, monitorOption },
    { ...deps, getRecommendationsByBatch: async () => matched },
    signal,
  )
}
