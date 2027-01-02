import { eq, sql } from 'drizzle-orm'
import type { Database } from '@/db'
import { settings, users } from '@/db/schema'
import { completeSetup, type SetupConfig } from './settings'
import { createTarget } from './targets'
import { type UserConnections, updateUserConnections } from './users'

type ApiKeyService = { url: string; apiKey: string; userId: string }

export type SetupServices = {
  userId?: number
  emby?: ApiKeyService
  jellyfin?: ApiKeyService
  plex?: {
    url: string
    token: string
    sectionId?: string
    /** Listener fields already verified against the Plex server. */
    account?: Pick<UserConnections, 'plexAccountId' | 'plexAccountName' | 'plexMachineIdentifier'>
  }
  subsonic?: { url: string; username: string; password: string }
  slskd?: {
    url: string
    apiKey?: string
    /** Completed downloads folder as Lidarr sees it; links slskd to the Lidarr target. */
    lidarrDownloadPath?: string
  }
}

export class SetupOwnerRequiredError extends Error {
  constructor() {
    super('Setup requires an existing owner')
    this.name = 'SetupOwnerRequiredError'
  }
}

export class SetupAlreadyCompleteError extends Error {
  constructor() {
    super('Setup already complete')
    this.name = 'SetupAlreadyCompleteError'
  }
}

export class SetupAdminRequiredError extends Error {
  constructor() {
    super('Setup requires an admin')
    this.name = 'SetupAdminRequiredError'
  }
}

export async function completeSetupWithServices(
  db: Database,
  config: SetupConfig,
  services: SetupServices = {},
) {
  const { userId, emby, jellyfin, plex, subsonic, slskd } = services
  const hasServices = Boolean(emby || jellyfin || plex || subsonic || slskd)
  const skipTlsVerify = config.skipTlsVerify ?? false
  return db.transaction(async (tx) => {
    // Serialize the anonymous bootstrap decision with user registration and role changes.
    await tx.execute(sql`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`)
    await tx.insert(settings).values({ id: 1, setupComplete: false }).onConflictDoNothing()
    const [current] = await tx
      .select({ setupComplete: settings.setupComplete })
      .from(settings)
      .where(eq(settings.id, 1))
      .for('update')
    if (!current) throw new Error('Setup settings unavailable')
    if (current.setupComplete) throw new SetupAlreadyCompleteError()

    if (services.userId) {
      const [owner] = await tx
        .select({ isAdmin: users.isAdmin })
        .from(users)
        .where(eq(users.id, services.userId))
        .for('update')
      if (!owner) throw new SetupOwnerRequiredError()
      if (!owner.isAdmin) throw new SetupAdminRequiredError()
    } else {
      const [existing] = await tx.select({ id: users.id }).from(users).limit(1)
      if (
        existing ||
        config.lidarrUrl ||
        config.lidarrApiKey ||
        hasServices ||
        !config.aiProvider?.trim()
      ) {
        throw new SetupOwnerRequiredError()
      }
    }

    let lidarrTargetId: number | undefined
    if (config.lidarrUrl && config.lidarrApiKey) {
      const target = await createTarget(tx, {
        type: 'lidarr',
        name: 'Lidarr',
        // References the server connection saved by completeSetup below.
        config: { useServerConnection: true },
        userId,
      })
      lidarrTargetId = target.id
    }
    const connections: Partial<UserConnections> = {
      ...(emby && { embyUrl: emby.url, embyApiKey: emby.apiKey, embyUserId: emby.userId }),
      ...(jellyfin && {
        jellyfinUrl: jellyfin.url,
        jellyfinApiKey: jellyfin.apiKey,
        jellyfinUserId: jellyfin.userId,
      }),
      ...(plex && {
        plexUrl: plex.url,
        plexToken: plex.token,
        plexSectionId: plex.sectionId ?? null,
        ...plex.account,
      }),
      ...(subsonic && {
        subsonicUrl: subsonic.url,
        subsonicUsername: subsonic.username,
        subsonicPassword: subsonic.password,
      }),
    }
    if (Object.keys(connections).length > 0) {
      await updateUserConnections(tx, userId as number, connections)
    }
    if (emby) {
      const target = { ...emby, skipTlsVerify }
      await createTarget(tx, { type: 'emby-playlist', name: 'Emby', config: target, userId })
    }
    if (jellyfin) {
      const target = { ...jellyfin, skipTlsVerify }
      await createTarget(tx, {
        type: 'jellyfin-playlist',
        name: 'Jellyfin',
        config: target,
        userId,
      })
    }
    if (plex) {
      const target = { url: plex.url, token: plex.token }
      await createTarget(tx, { type: 'plex-playlist', name: 'Plex', config: target, userId })
    }
    if (subsonic) {
      await createTarget(tx, {
        type: 'navidrome-playlist',
        name: 'Navidrome / Subsonic',
        config: { ...subsonic },
        userId,
      })
    }
    if (slskd) {
      const { lidarrDownloadPath, ...connection } = slskd
      const link =
        lidarrDownloadPath && lidarrTargetId !== undefined
          ? { lidarrTargetId, lidarrDownloadPath }
          : {}
      await createTarget(tx, {
        type: 'slskd',
        name: 'slskd',
        config: { ...connection, skipTlsVerify, ...link },
        userId,
      })
    }
    return completeSetup(tx, config)
  })
}
