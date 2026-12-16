import { createHash } from 'node:crypto'
import type { MBReleaseGroup } from '@/core/clients/musicbrainz'
import { normalizeAlbumTitle } from '@/core/library/normalize'
import {
  DEFAULT_SLSKD_RELEASE_TYPES,
  SLSKD_RELEASE_TYPES,
  type SlskdReleaseType,
} from '@/core/targets/types'

export type SlskdRunnerReleaseGroup = Pick<MBReleaseGroup, 'type' | 'secondaryTypes'> & {
  releaseGroupMbid: string
  releaseTitle: string
}

export type SlskdRunnerQueueInput = {
  sourceType: 'standalone_approval' | 'combined_approval'
  userId: number
  targetId: number
  recommendationId?: number
  lidarrArtistId?: number
  artist: {
    mbid: string
    name: string
  }
}

export type SlskdRunnerQueueAlbumInput = {
  sourceType: 'standalone_approval' | 'combined_approval'
  userId: number
  targetId: number
  recommendationId?: number
  lidarrArtistId?: number
  artist: {
    mbid: string
    name: string
  }
  releaseGroupMbid: string
}

export type SlskdRunnerDeps = {
  // Per-target selection; unset keeps the albums + EPs default.
  releaseTypes?: readonly SlskdReleaseType[]
  resolveReleaseGroups: (artistMbid: string) => Promise<SlskdRunnerReleaseGroup[]>
  findActiveJob: (workKey: string) => Promise<{ id: number } | null>
  createJob: (input: {
    userId: number
    targetId: number
    recommendationId?: number
    sourceType: 'standalone_approval' | 'combined_approval'
    workKey: string
    artistMbid: string
    artistName: string
    releaseGroupMbid: string
    releaseTitle: string
    lidarrArtistId?: number
  }) => Promise<{ id: number; state?: string }>
}

export function buildSlskdWorkKey(
  targetId: number,
  artistMbid: string,
  releaseGroupMbid: string,
): string {
  const hash = createHash('sha1')
    .update(`${targetId}:${artistMbid}:${releaseGroupMbid}`)
    .digest('hex')
  return `slskd:${hash}`
}

export function resolveSlskdReleaseTypes(value: unknown): readonly SlskdReleaseType[] {
  const picked = Array.isArray(value)
    ? SLSKD_RELEASE_TYPES.filter((type) => value.includes(type))
    : []
  return picked.length > 0 ? picked : DEFAULT_SLSKD_RELEASE_TYPES
}

// Primary type album/ep/single with no secondary types counts as itself. Compilation
// and Live are MusicBrainz secondary types on any of those primaries and need their own
// selection. Any other secondary type (Remix, DJ-mix, Soundtrack...) or primary
// (Other, Broadcast) is never queued, and neither is missing secondary-type data.
function matchesSelection(release: SlskdRunnerReleaseGroup, selected: ReadonlySet<string>) {
  const primary = release.type.toLowerCase()
  if (primary !== 'album' && primary !== 'ep' && primary !== 'single') return false
  const secondary = release.secondaryTypes?.map((type) => type.toLowerCase())
  if (!secondary) return false
  if (secondary.length === 0) return selected.has(primary)
  return secondary.every(
    (type) => (type === 'compilation' || type === 'live') && selected.has(type),
  )
}

export function createSlskdRunner(deps: SlskdRunnerDeps) {
  async function queueArtist(input: SlskdRunnerQueueInput): Promise<{ success: boolean }> {
    const candidates = await deps.resolveReleaseGroups(input.artist.mbid)
    const selected = new Set<string>(deps.releaseTypes ?? DEFAULT_SLSKD_RELEASE_TYPES)
    const wanted = candidates.filter(
      (release) => matchesSelection(release, selected) && normalizeAlbumTitle(release.releaseTitle),
    )
    const titleOf = (release: SlskdRunnerReleaseGroup) => normalizeAlbumTitle(release.releaseTitle)
    const primaryOf = (release: SlskdRunnerReleaseGroup) => release.type.toLowerCase()
    // distinct albums can share a title (self-titled records), so albums never collapse;
    // an EP collapses into a same-title album, a single into a same-title album or EP.
    const titlesOf = (...primaries: string[]) =>
      new Set(wanted.filter((r) => primaries.includes(primaryOf(r))).map(titleOf))
    const albumTitles = titlesOf('album')
    const epTitles = titlesOf('ep')
    const seen = new Set<string>()
    const releaseGroups = wanted.filter((release) => {
      const primary = primaryOf(release)
      if (primary === 'album') return true
      const title = titleOf(release)
      if (albumTitles.has(title) || seen.has(`${primary}:${title}`)) return false
      if (primary === 'single' && epTitles.has(title)) return false
      seen.add(`${primary}:${title}`)
      return true
    })

    if (releaseGroups.length === 0) {
      return { success: false }
    }

    let createdOrExisting = 0

    for (const releaseGroup of releaseGroups) {
      const workKey = buildSlskdWorkKey(
        input.targetId,
        input.artist.mbid,
        releaseGroup.releaseGroupMbid,
      )
      const existing = await deps.findActiveJob(workKey)
      if (existing) {
        createdOrExisting++
        continue
      }

      const job = await deps.createJob({
        userId: input.userId,
        targetId: input.targetId,
        recommendationId: input.recommendationId,
        sourceType: input.sourceType,
        workKey,
        artistMbid: input.artist.mbid,
        artistName: input.artist.name,
        releaseGroupMbid: releaseGroup.releaseGroupMbid,
        releaseTitle: releaseGroup.releaseTitle,
        lidarrArtistId: input.lidarrArtistId,
      })
      if (job.state === 'failed') continue
      createdOrExisting++
    }

    return { success: createdOrExisting > 0 }
  }

  async function queueAlbum(input: SlskdRunnerQueueAlbumInput): Promise<{ success: boolean }> {
    const releaseGroups = await deps.resolveReleaseGroups(input.artist.mbid)
    const match = releaseGroups.find((rg) => rg.releaseGroupMbid === input.releaseGroupMbid)

    if (!match) {
      return { success: false }
    }

    const workKey = buildSlskdWorkKey(input.targetId, input.artist.mbid, match.releaseGroupMbid)
    const existing = await deps.findActiveJob(workKey)
    if (existing) {
      return { success: true }
    }

    const job = await deps.createJob({
      userId: input.userId,
      targetId: input.targetId,
      recommendationId: input.recommendationId,
      sourceType: input.sourceType,
      workKey,
      artistMbid: input.artist.mbid,
      artistName: input.artist.name,
      releaseGroupMbid: match.releaseGroupMbid,
      releaseTitle: match.releaseTitle,
      lidarrArtistId: input.lidarrArtistId,
    })

    return { success: job.state !== 'failed' }
  }

  return {
    queueArtist,
    queueAlbum,
  }
}
