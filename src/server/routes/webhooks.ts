import { Hono } from 'hono'
import { decryptChannelSecrets } from '@/core/crypto'
import { notifyAlbumReady } from '@/core/notifications/album-ready'
import { errMsg, isValidMbid } from '@/core/validation'
import { markRecommendationsImported } from '@/db/queries/recommendations'
import { mergePreferences } from '@/db/schema'
import type { AppDependencies } from '@/server'
import { adminRequired } from '@/server/helpers/auth-problems'
import { requireSessionUser } from '@/server/helpers/require-user'
import { zJson } from '@/server/schemas/validator'
import { lidarrWebhookSchema } from '@/server/schemas/webhooks'
import type { HonoEnv } from '@/server/types'

export function webhookRoutes(deps: Pick<AppDependencies, 'db' | 'getUserById' | 'getSettings'>) {
  const router = new Hono<HonoEnv>()

  router.post('/api/v1/webhooks/lidarr', zJson(lidarrWebhookSchema), async (c) => {
    const auth = requireSessionUser(c)
    if (!auth.ok) return auth.response
    // The account must be an admin because this touches every user's approvals, but a write token is
    // enough: Lidarr should not have to store an admin-scoped one.
    if (c.get('legacyTokenAuth') || !(await deps.getUserById(auth.userId))?.isAdmin)
      return adminRequired(c)

    const { eventType, isUpgrade, artist, album } = c.req.valid('json')
    const artistMbid = artist?.mbId
    const albumMbid = album?.mbId
    if (
      eventType !== 'Download' ||
      isUpgrade ||
      !isValidMbid(artistMbid) ||
      !isValidMbid(albumMbid)
    )
      return c.json({ matched: 0 })

    const imported = await markRecommendationsImported(deps.db, {
      artistMbid,
      albumMbid,
    })
    if (imported.length > 0) {
      const names = { artistName: artist?.name ?? '', albumTitle: album?.title ?? '' }
      void (async () => {
        const settings = await deps.getSettings()
        const channels = decryptChannelSecrets(
          mergePreferences(settings?.preferences).channels ?? [],
        )
        for (const { id, userId } of imported) {
          const owner = userId === null ? null : await deps.getUserById(userId)
          await notifyAlbumReady(channels, owner, { recommendationId: id, ...names })
        }
      })().catch((error) => console.error('[webhooks] Notification failed:', errMsg(error)))
    }
    return c.json({ matched: imported.length })
  })

  return router
}
