import { Hono } from 'hono'
import { envConfig } from '@/config/env'
import { mediaServerTargetPolicy } from '@/core/clients/media-server-policy'
import { detectApps } from '@/core/detect-apps'
import { checkTargetUrl } from '@/core/net/guarded-fetch'
import type { SetupConfig } from '@/db/queries/settings'
import {
  SetupAdminRequiredError,
  SetupAlreadyCompleteError,
  SetupOwnerRequiredError,
  type SetupServices,
} from '@/db/queries/setup'
import type { AppDependencies } from '@/server'
import { adminRequired, notAuthenticated } from '@/server/helpers/auth-problems'
import { verifyPlexAccount } from '@/server/helpers/plex-account'
import { invalidMediaServerUrl, problem } from '@/server/helpers/problem'
import { resolveAdmin } from '@/server/middleware/admin-guard'
import { setupCompleteSchema } from '@/server/schemas/setup'
import { httpUrl } from '@/server/schemas/targets'
import { zJson } from '@/server/schemas/validator'
import type { HonoEnv } from '@/server/types'

/** Fields that must arrive together for each app. */
const SERVICE_FIELDS = {
  plex: ['plexUrl', 'plexToken'],
  jellyfin: ['jellyfinUrl', 'jellyfinApiKey', 'jellyfinUserId'],
  emby: ['embyUrl', 'embyApiKey', 'embyUserId'],
  subsonic: ['subsonicUrl', 'subsonicUsername', 'subsonicPassword'],
} as const

export function setupRoutes(deps: AppDependencies) {
  const router = new Hono<HonoEnv>()
  const GLOBAL_SETUP_FIELDS = new Set([
    'lidarrUrl',
    'lidarrApiKey',
    'skipTlsVerify',
    'aiProvider',
    'aiApiKey',
    'aiModel',
    'aiBaseUrl',
    'preferences',
  ])

  router.get('/api/v1/setup/status', async (c) => {
    const complete = await deps.isSetupComplete()
    return c.json({ setupComplete: complete })
  })

  // The setup guard only lets signed-in callers through before setup; an anonymous first run
  // counts as admin elsewhere and must not reach the network from here.
  router.get('/api/v1/setup/detect', async (c) => {
    if (!c.get('userId')) return notAuthenticated(c)
    if (!(await resolveAdmin(c, deps.getUserById))) return adminRequired(c)
    return c.json({ apps: await detectApps() })
  })

  router.post('/api/v1/setup/complete', zJson(setupCompleteSchema), async (c) => {
    const alreadyDone = await deps.isSetupComplete()
    if (alreadyDone) {
      return c.json({ error: 'Setup already complete' }, 409)
    }

    const body = c.req.valid('json') as Record<string, unknown>
    const sanitized = Object.fromEntries(
      Object.entries(body).filter(([key, value]) => GLOBAL_SETUP_FIELDS.has(key) && value != null),
    )

    const missing: string[] = []
    const hasValue = (value: unknown) => typeof value === 'string' && value.trim().length > 0
    // AI is optional: listening sources added later can drive discovery on their own
    if (hasValue(sanitized.aiProvider) && !hasValue(sanitized.aiModel)) {
      missing.push('aiModel (required when aiProvider is set)')
    }
    if (hasValue(sanitized.aiModel) && !hasValue(sanitized.aiProvider)) {
      missing.push('aiProvider (required when aiModel is set)')
    }
    // Lidarr is optional - only validate if partially provided
    if ((sanitized.lidarrUrl || sanitized.lidarrApiKey) && !hasValue(sanitized.lidarrApiKey)) {
      missing.push('lidarrApiKey (required when lidarrUrl is set)')
    }
    if ((sanitized.lidarrUrl || sanitized.lidarrApiKey) && !hasValue(sanitized.lidarrUrl)) {
      missing.push('lidarrUrl (required when lidarrApiKey is set)')
    }
    // Every app is optional - only validate the ones that are partially provided
    const requested = (fields: readonly string[]) => fields.some((field) => body[field])
    for (const fields of Object.values(SERVICE_FIELDS)) {
      if (requested(fields) && !fields.every((field) => hasValue(body[field]))) {
        missing.push(`${fields.slice(0, -1).join(', ')} and ${fields.at(-1)} (required together)`)
      }
    }
    if (body.slskdApiKey && !hasValue(body.slskdUrl)) {
      missing.push('slskdUrl (required when slskdApiKey is set)')
    }
    if (
      body.slskdLidarrDownloadPath &&
      (!hasValue(body.slskdUrl) || !hasValue(sanitized.lidarrUrl))
    ) {
      missing.push('slskdUrl and lidarrUrl (required when slskdLidarrDownloadPath is set)')
    }

    if (missing.length > 0) {
      return c.json({ error: 'Missing required fields', fields: missing }, 400)
    }

    const userId = c.get('userId')
    const firstRun = !envConfig.authToken && (await deps.getUserCount()) === 0
    if (!firstRun && !userId) return notAuthenticated(c)
    // Admin only when signed in or past first run; anonymous first-run bootstrap stays open.
    const isAdmin = userId ? await resolveAdmin(c, deps.getUserById) : false
    if (userId && !isAdmin) return adminRequired(c)
    // Public bootstrap stays AI-only; anything else needs the signed-in owner
    const wantsServices = Boolean(
      sanitized.lidarrUrl || body.slskdUrl || Object.values(SERVICE_FIELDS).some(requested),
    )
    if ((wantsServices || !hasValue(sanitized.aiProvider)) && !userId) return notAuthenticated(c)

    for (const field of ['plexUrl', 'jellyfinUrl', 'embyUrl', 'subsonicUrl']) {
      if (!body[field]) continue
      try {
        checkTargetUrl(body[field] as string, mediaServerTargetPolicy())
      } catch (err) {
        return invalidMediaServerUrl(c, field, err)
      }
    }
    if (body.slskdUrl && !httpUrl.safeParse(body.slskdUrl).success) {
      return problem(
        c,
        'invalid-slskd-url',
        'Invalid slskd URL',
        400,
        'slskdUrl: URL must start with http:// or https://',
      )
    }

    const text = (field: string) => body[field] as string
    const services: SetupServices = { userId }
    if (body.embyUrl) {
      services.emby = {
        url: text('embyUrl'),
        apiKey: text('embyApiKey'),
        userId: text('embyUserId'),
      }
    }
    if (body.jellyfinUrl) {
      services.jellyfin = {
        url: text('jellyfinUrl'),
        apiKey: text('jellyfinApiKey'),
        userId: text('jellyfinUserId'),
      }
    }
    if (body.subsonicUrl) {
      services.subsonic = {
        url: text('subsonicUrl'),
        username: text('subsonicUsername'),
        password: text('subsonicPassword'),
      }
    }
    if (body.slskdUrl) {
      services.slskd = {
        url: text('slskdUrl').trim(),
        ...(body.slskdApiKey ? { apiKey: text('slskdApiKey') } : {}),
        ...(body.slskdLidarrDownloadPath
          ? { lidarrDownloadPath: text('slskdLidarrDownloadPath') }
          : {}),
      }
    }
    if (body.plexUrl) {
      const plex = { url: text('plexUrl'), token: text('plexToken') }
      const sectionId = (body.plexSectionId as string | undefined) ?? ''
      services.plex = { ...plex, ...(sectionId ? { sectionId } : {}) }
      if (typeof body.plexAccountId === 'number') {
        const verified = await verifyPlexAccount({
          ...plex,
          sectionId,
          accountId: body.plexAccountId,
        })
        if (!verified.ok) {
          return problem(c, 'invalid-plex-account', 'Invalid Plex account', 400, verified.detail)
        }
        services.plex.account = verified.fields
      }
    }

    try {
      await deps.completeSetup(sanitized as SetupConfig, services)
    } catch (error) {
      if (error instanceof SetupOwnerRequiredError) return notAuthenticated(c)
      if (error instanceof SetupAdminRequiredError) return adminRequired(c)
      if (error instanceof SetupAlreadyCompleteError) {
        return c.json({ error: 'Setup already complete' }, 409)
      }
      return problem(
        c,
        'setup-failed',
        'Setup could not be saved',
        500,
        undefined,
        undefined,
        'setup.failed',
      )
    }

    return c.body(null, 204)
  })

  return router
}
