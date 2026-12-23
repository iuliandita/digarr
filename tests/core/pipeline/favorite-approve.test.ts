// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { approveFavorited } from '@/core/pipeline/favorite-approve'

const rec = (id: number, name: string) => ({
  id,
  score: 0.1,
  status: 'pending',
  kind: 'artist',
  recommendedReleaseGroupId: null,
  artist: { mbid: `mbid-${id}`, name },
})

function makeDeps(pending = [rec(1, 'Kokoroko'), rec(2, 'Nobody')]) {
  return {
    getRecommendationsByBatch: vi.fn(),
    getPendingRecommendations: vi.fn(async () => pending),
    getEnabledTargets: vi.fn().mockResolvedValue([]),
    updateRecommendationStatus: vi.fn(),
  }
}

const options = (over = {}) => ({
  monitorOption: 'all' as const,
  blockedMbids: new Set<string>(),
  lookupMbid: vi.fn(async (): Promise<string | undefined> => undefined),
  ...over,
})
const approvedIds = (deps: ReturnType<typeof makeDeps>) =>
  deps.updateRecommendationStatus.mock.calls.map(([id]) => id)

describe('approveFavorited', () => {
  it('approves pending artists that are favorites', async () => {
    const deps = makeDeps()
    expect(await approveFavorited([{ name: ' kokoroko ' }], deps, options())).toEqual({
      approved: 1,
      failed: 0,
    })
    expect(deps.updateRecommendationStatus).toHaveBeenCalledExactlyOnceWith(1, 'approved', {
      targetActions: {},
    })
  })

  it.each([
    ['a favorite with another MusicBrainz ID', [{ name: 'Nirvana', mbid: 'other' }], []],
    ['the namesake whose ID matches', [{ name: 'Nirvana', mbid: 'MBID-5' }], [5]],
    ['a name shared by two pending artists', [{ name: 'Nirvana' }], []],
    ['a track artist whose ID is looked up', [{ name: 'Nirvana', libraryId: '7' }], [4]],
  ])('handles %s', async (_title, favorites, expected) => {
    const deps = makeDeps([rec(4, 'Nirvana'), rec(5, 'Nirvana')])
    await approveFavorited(favorites, deps, options({ lookupMbid: async () => 'mbid-4' }))
    expect(approvedIds(deps)).toEqual(expected)
  })

  it('leaves blocked artists, policy refusals and rows rejected meanwhile alone', async () => {
    const favorites = [{ name: 'Kokoroko' }]
    const blocked = makeDeps()
    await approveFavorited(favorites, blocked, options({ blockedMbids: new Set(['mbid-1']) }))
    const refused = makeDeps()
    await approveFavorited(favorites, { ...refused, canApprove: async () => false }, options())
    const rejected = makeDeps()
    rejected.getPendingRecommendations.mockResolvedValueOnce([rec(1, 'Kokoroko')])
    rejected.getPendingRecommendations.mockResolvedValueOnce([])
    await approveFavorited(favorites, rejected, options())
    expect([blocked, refused, rejected].flatMap(approvedIds)).toEqual([])
  })
})
