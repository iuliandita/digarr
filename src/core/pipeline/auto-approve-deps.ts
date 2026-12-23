import { type ApprovalPolicyUser, requiresApprovalRequest } from '@/core/approvals/policy'
import type { JobRecorder } from '@/core/jobs/types'
import type { ListedRecommendation, ListRecommendationsResult } from '@/db/queries/recommendations'
import type { AutoApproveDeps } from './auto-approve'

const BATCH_PAGE_LIMIT = 1000

export function buildAutoApproveDeps(options: {
  userId?: number
  user: ApprovalPolicyUser | null
  listRecommendations: (filters: {
    batchId?: number
    status?: string
    userId?: number
    kind?: 'artist' | 'album'
    limit: number
    offset?: number
  }) => Promise<Pick<ListRecommendationsResult, 'items'>>
  getRecommendation: (id: number) => Promise<{ status: string } | null>
  getEnabledTargets: AutoApproveDeps['getEnabledTargets']
  updateRecommendationStatus: AutoApproveDeps['updateRecommendationStatus']
  jobRecorder?: JobRecorder
  skyhookWarmer?: { warm: (mbid: string) => Promise<void> } | null
}): AutoApproveDeps {
  const { userId, user, skyhookWarmer } = options
  const toCandidate = (r: ListedRecommendation) => ({
    id: r.id,
    score: r.score,
    status: r.status,
    kind: r.kind,
    recommendedReleaseGroupId: r.recommendedReleaseGroupId,
    artist: { mbid: r.artist.mbid, name: r.artist.name },
  })
  return {
    getRecommendationsByBatch: async (batchId) => {
      const result = await options.listRecommendations({ batchId, limit: BATCH_PAGE_LIMIT })
      return result.items.map(toCandidate)
    },
    ...(userId === undefined
      ? {}
      : {
          getPendingRecommendations: async () => {
            const items: ListedRecommendation[] = []
            for (;;) {
              const page = await options.listRecommendations({
                status: 'pending',
                userId,
                kind: 'artist',
                limit: BATCH_PAGE_LIMIT,
                offset: items.length,
              })
              items.push(...page.items)
              if (page.items.length < BATCH_PAGE_LIMIT) return items.map(toCandidate)
            }
          },
        }),
    isPending: async (id) => (await options.getRecommendation(id))?.status === 'pending',
    getEnabledTargets: options.getEnabledTargets,
    userId,
    jobRecorder: options.jobRecorder,
    ...(user && user.approvalPolicy !== 'direct'
      ? { canApprove: async (score: number) => !requiresApprovalRequest(user, score) }
      : {}),
    updateRecommendationStatus: (id, status, extra) =>
      options.updateRecommendationStatus(id, status, { ...extra, onlyIfPending: true }),
    warmArtist: skyhookWarmer ? (mbid) => skyhookWarmer.warm(mbid) : undefined,
  }
}
