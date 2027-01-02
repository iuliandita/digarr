import { redactSecrets } from '@/core/providers/retry'
import { errMsg } from '@/core/validation'
import type { UserConnections } from '@/db/queries/users'

type PlexAccountFields = Pick<
  UserConnections,
  'plexAccountId' | 'plexAccountName' | 'plexMachineIdentifier'
>

/** Checks a chosen Plex listener and library against the server and returns the fields to save. */
export async function verifyPlexAccount(choice: {
  url: string
  token: string
  sectionId: string
  accountId: number
}): Promise<{ ok: true; fields: PlexAccountFields } | { ok: false; detail: string }> {
  const { url, token, sectionId, accountId } = choice
  if (!sectionId) {
    return {
      ok: false,
      detail: 'Select a Plex music library before selecting a listening account',
    }
  }
  try {
    const { createPlexClient } = await import('@/core/clients/plex')
    const plex = createPlexClient(url, token, { sectionId })
    const [identity, accounts, sections] = await Promise.all([
      plex.getIdentity(),
      plex.getAccounts(),
      plex.getMusicSections(),
    ])
    const account = accounts.find((candidate) => candidate.id === accountId)
    if (!account) {
      return { ok: false, detail: 'The selected Plex account is not available on this server' }
    }
    if (!sections.some((section) => section.key === sectionId)) {
      return {
        ok: false,
        detail: 'The selected Plex music library is not available on this server',
      }
    }
    return {
      ok: true,
      fields: {
        plexAccountId: account.id,
        plexAccountName: account.name,
        plexMachineIdentifier: identity.machineIdentifier,
      },
    }
  } catch (error: unknown) {
    const detail = redactSecrets(errMsg(error)).replace(/\s+/g, ' ').trim().slice(0, 300)
    return { ok: false, detail: detail || 'Could not verify the selected Plex account' }
  }
}
