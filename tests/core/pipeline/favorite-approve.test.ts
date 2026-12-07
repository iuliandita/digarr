// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { approveFavorited } from '@/core/pipeline/favorite-approve'

const rec = (id: number, name: string, kind = 'artist') => ({
  id,
  score: 0.1,
  status: 'pending',
  kind,
  recommendedReleaseGroupId: null,
  artist: { mbid: `mbid-${id}`, name },
})

function makeDeps(canApprove?: () => Promise<boolean>) {
  return {
    getRecommendationsByBatch: vi.fn(),
    getPendingRecommendations: vi
      .fn()
      .mockResolvedValue([rec(1, 'Kokoroko'), rec(2, 'Nobody'), rec(3, 'Kokoroko', 'album')]),
    getEnabledTargets: vi.fn().mockResolvedValue([]),
    updateRecommendationStatus: vi.fn(),
    canApprove,
  }
}

describe('approveFavorited', () => {
  it('approves only pending artist suggestions that are favourites', async () => {
    const deps = makeDeps()
    const result = await approveFavorited([' kokoroko '], 'all', deps)
    expect(result).toEqual({ approved: 1, failed: 0 })
    expect(deps.updateRecommendationStatus).toHaveBeenCalledExactlyOnceWith(1, 'approved', {
      targetActions: {},
    })
    expect(deps.getRecommendationsByBatch).not.toHaveBeenCalled()
  })

  it('respects the approval policy and does nothing without favourites', async () => {
    const blocked = makeDeps(async () => false)
    expect(await approveFavorited(['Kokoroko'], 'all', blocked)).toEqual({ approved: 0, failed: 0 })
    expect(blocked.updateRecommendationStatus).not.toHaveBeenCalled()
    const none = makeDeps()
    await approveFavorited([], 'all', none)
    expect(none.getPendingRecommendations).not.toHaveBeenCalled()
  })
})
