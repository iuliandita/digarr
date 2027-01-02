import { Hono } from 'hono'
import { envConfig } from '@/config/env'
import { createAudioMuseClient } from '@/core/clients/audiomuse'
import { createDiscogsClient } from '@/core/clients/discogs'
import { createEmbyClient } from '@/core/clients/emby'
import { createJellyfinClient } from '@/core/clients/jellyfin'
import { createLastFmClient } from '@/core/clients/lastfm'
import { createLidarrClient } from '@/core/clients/lidarr'
import { createListenBrainzClient } from '@/core/clients/listenbrainz'
import { mediaServerTargetPolicy } from '@/core/clients/media-server-policy'
import { createMusicAssistantClient } from '@/core/clients/music-assistant'
import { createPlexClient } from '@/core/clients/plex'
import { createSubsonicClient } from '@/core/clients/subsonic'
import { decryptField } from '@/core/crypto'
import {
  checkAccess,
  checkBackupFolder,
  checkServices,
  type ServiceProbe,
  type SetupCheck,
} from '@/core/ops/check-setup'
import { inspectBackupDir } from '@/core/ops/upgrade'
import {
  resolveLidarrTargetConnection,
  resolveLinkedLidarrConfig,
  serverLidarrConnection,
  usesServerConnection,
} from '@/core/targets/lidarr-connection'
import { validateAiBaseUrl } from '@/core/url-safety'
import { getUserConnections, type UserConnections } from '@/db/queries/users'
import type { AppDependencies } from '@/server'
import { problem } from '@/server/helpers/problem'
import { expectedOrigin } from '@/server/middleware/csrf'
import { browserCookieSecure } from '@/server/middleware/session-cookie'
import type { HonoEnv } from '@/server/types'

type Settings = Awaited<ReturnType<AppDependencies['getSettings']>>
type Target = Awaited<ReturnType<AppDependencies['targetQueries']['getAllTargets']>>[number]

/** Target types whose servers go through the media-server address rules. */
const MEDIA_SERVER_TARGETS = new Set([
  'jellyfin',
  'jellyfin-playlist',
  'emby-playlist',
  'plex-playlist',
  'navidrome-playlist',
  'music-assistant-playlist',
])

function parseBrowserOrigin(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null
  } catch {
    return null
  }
}

function serverProbes(deps: AppDependencies, settings: Settings): ServiceProbe[] {
  const probes: ServiceProbe[] = []
  const lidarr = serverLidarrConnection(settings)
  if (lidarr) {
    const client = createLidarrClient(lidarr.url, lidarr.apiKey, lidarr.skipTlsVerify)
    probes.push({ id: 'lidarr', name: 'Lidarr', ...lidarr, lidarr, test: client.testConnection })
  }
  if (settings?.aiProvider) {
    const { aiProvider, aiModel, aiApiKey, aiBaseUrl } = settings
    probes.push({
      id: 'ai',
      name: `AI (${aiProvider})`,
      ...(aiBaseUrl ? { url: aiBaseUrl } : {}),
      test: async () => {
        if (aiBaseUrl) {
          const valid = await validateAiBaseUrl(aiBaseUrl, aiProvider, 'AI base URL')
          if (!valid.ok) return { success: false, message: valid.message }
        }
        const provider = await deps.providerRegistry.create(aiProvider, {
          apiKey: aiApiKey ?? null,
          model: aiModel ?? '',
          baseUrl: aiBaseUrl || null,
          timeoutSeconds: envConfig.aiTimeoutSeconds ?? null,
        })
        return provider.testConnection()
      },
    })
  }
  const prefs = settings?.preferences
  if (prefs?.audiomuseUrl) {
    const url = prefs.audiomuseUrl
    const skipTlsVerify = prefs.audiomuseSkipTlsVerify ?? false
    probes.push({
      id: 'audiomuse',
      name: 'AudioMuse-AI',
      url,
      skipTlsVerify,
      test: async () =>
        createAudioMuseClient({
          url,
          token: decryptField(prefs.audiomuseToken) ?? '',
          skipTlsVerify,
        }).testConnection(),
    })
  }
  return probes
}

function accountProbes(user: UserConnections | null, settings: Settings): ServiceProbe[] {
  if (!user) return []
  const probes: ServiceProbe[] = []
  const skipTlsVerify = settings?.skipTlsVerify ?? false
  const policy = mediaServerTargetPolicy()
  if (user.plexUrl && user.plexToken) {
    const client = createPlexClient(user.plexUrl, user.plexToken, {
      sectionId: user.plexSectionId,
      accountId: user.plexAccountId,
    })
    probes.push({
      id: 'plex',
      name: 'Plex',
      url: user.plexUrl,
      policy,
      test: client.testConnection,
    })
  }
  if (user.jellyfinUrl && user.jellyfinApiKey) {
    const client = createJellyfinClient(
      user.jellyfinUrl,
      user.jellyfinApiKey,
      user.jellyfinUserId ?? '',
      { skipTlsVerify, libraryId: user.jellyfinLibraryId },
    )
    probes.push({
      id: 'jellyfin',
      name: 'Jellyfin',
      url: user.jellyfinUrl,
      skipTlsVerify,
      policy,
      test: client.testConnection,
    })
  }
  if (user.embyUrl && user.embyApiKey) {
    const client = createEmbyClient(user.embyUrl, user.embyApiKey, user.embyUserId ?? '', {
      skipTlsVerify,
      libraryId: user.embyLibraryId,
    })
    probes.push({
      id: 'emby',
      name: 'Emby',
      url: user.embyUrl,
      skipTlsVerify,
      policy,
      test: client.testConnection,
    })
  }
  if (user.subsonicUrl && user.subsonicUsername && user.subsonicPassword) {
    const client = createSubsonicClient(
      user.subsonicUrl,
      user.subsonicUsername,
      user.subsonicPassword,
      { skipTlsVerify },
    )
    probes.push({
      id: 'subsonic',
      name: 'Navidrome / Subsonic',
      url: user.subsonicUrl,
      skipTlsVerify,
      policy,
      test: client.testConnection,
    })
  }
  if (user.musicAssistantUrl && user.musicAssistantToken) {
    const client = createMusicAssistantClient(user.musicAssistantUrl, user.musicAssistantToken, {
      skipTlsVerify,
    })
    probes.push({
      id: 'music-assistant',
      name: 'Music Assistant',
      url: user.musicAssistantUrl,
      skipTlsVerify,
      policy,
      test: client.testConnection,
    })
  }
  if (user.listenbrainzUsername) {
    const client = createListenBrainzClient(user.listenbrainzUsername, user.listenbrainzToken ?? '')
    probes.push({ id: 'listenbrainz', name: 'ListenBrainz', test: client.testConnection })
  }
  if (user.lastfmUsername && user.lastfmApiKey) {
    const client = createLastFmClient(user.lastfmUsername, user.lastfmApiKey)
    probes.push({ id: 'lastfm', name: 'Last.fm', test: client.testConnection })
  }
  if (user.discogsUsername && user.discogsToken) {
    const client = createDiscogsClient(user.discogsToken, user.discogsUsername)
    probes.push({ id: 'discogs', name: 'Discogs', test: client.testConnection })
  }
  return probes
}

function targetProbes(
  deps: AppDependencies,
  targets: Target[],
  settings: Settings,
): ServiceProbe[] {
  return targets.flatMap((target) => {
    const { config } = target
    // The Lidarr connection in settings has its own row, and Spotify targets use OAuth.
    if (!target.enabled || usesServerConnection(config) || typeof config.url !== 'string') return []
    const linked =
      config.lidarrTargetId == null
        ? undefined
        : resolveLinkedLidarrConfig(
            target,
            targets.find((other) => other.id === Number(config.lidarrTargetId)),
            settings,
          )
    const lidarr = target.type === 'lidarr' ? resolveLidarrTargetConnection(config, settings) : null
    return [
      {
        id: `target-${target.id}`,
        name: target.name,
        url: config.url,
        skipTlsVerify: config.skipTlsVerify === true,
        ...(MEDIA_SERVER_TARGETS.has(target.type) ? { policy: mediaServerTargetPolicy() } : {}),
        ...(lidarr ? { lidarr } : {}),
        test: () => deps.testTargetConnection(target.type, config, linked),
      },
    ]
  })
}

/** Mounted behind the /api/v1/admin guard. GET, so a wrong address cannot block the check itself. */
export function checkSetupRoutes(deps: AppDependencies) {
  const router = new Hono<HonoEnv>()

  router.get('/api/v1/admin/check-setup', async (c) => {
    const checks: SetupCheck[] = []
    const origin = c.req.query('origin')
    if (origin !== undefined) {
      const browserOrigin = parseBrowserOrigin(origin)
      if (!browserOrigin) {
        return problem(
          c,
          'invalid-origin',
          'Invalid origin',
          400,
          'origin must be an http:// or https:// address',
        )
      }
      const expected = expectedOrigin(c.req.url)
      checks.push(
        ...checkAccess({
          browserOrigin,
          expectedOrigin: expected,
          allowedOrigin: envConfig.allowedOrigin,
          // An unusable ALLOWED_ORIGIN is already reported by the address check.
          secureCookies: expected ? browserCookieSecure(c) : false,
        }),
      )
    }

    const userId = c.get('userId')
    const [settings, connections, targets] = await Promise.all([
      deps.getSettings(),
      userId ? getUserConnections(deps.db, userId) : null,
      deps.targetQueries.getAllTargets(),
    ])
    checks.push(
      ...(await checkServices([
        ...serverProbes(deps, settings),
        ...accountProbes(connections, settings),
        ...targetProbes(deps, targets, settings),
      ])),
      checkBackupFolder(inspectBackupDir()),
    )
    return c.json({ checks })
  })

  return router
}
