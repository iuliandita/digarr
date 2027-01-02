import { lookup } from 'node:dns/promises'
import { guardedFetch } from '@/core/net/guarded-fetch'
import { isRfc1918 } from '@/core/validation'

/** Usual container names and ports. Nothing else on the network is contacted. */
const CANDIDATES = {
  lidarr: 'http://lidarr:8686',
  plex: 'http://plex:32400',
  jellyfin: 'http://jellyfin:8096',
  emby: 'http://emby:8096',
  subsonic: 'http://navidrome:4533',
  slskd: 'http://slskd:5030',
} as const

const TIMEOUT_MS = 1500

export type DetectedApp = { id: keyof typeof CANDIDATES; url: string }

async function answers(url: string): Promise<boolean> {
  try {
    // A public address means a wildcard DNS record answered, not a neighbouring container.
    const { address } = await lookup(new URL(url).hostname)
    if (!isRfc1918(address)) return false
    const res = await guardedFetch(
      url,
      { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) },
      { policy: 'lan' },
    )
    await res.body?.cancel()
    return true
  } catch {
    return false
  }
}

export async function detectApps(): Promise<DetectedApp[]> {
  const entries = Object.entries(CANDIDATES) as Array<[DetectedApp['id'], string]>
  const found = await Promise.all(
    entries.map(async ([id, url]) => ((await answers(url)) ? { id, url } : null)),
  )
  return found.filter((app) => app !== null)
}
