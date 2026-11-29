import {
  type createMusicBrainzClient,
  type MBReleaseGroup,
  MusicBrainzHttpError,
} from '@/core/clients/musicbrainz'
import { isSpecialPurposeArtist } from '@/core/clients/musicbrainz-special-purpose'

type MBClient = Pick<
  ReturnType<typeof createMusicBrainzClient>,
  'getReleaseGroups' | 'getReleaseGroupsIfCached'
>

type OwnedAlbum = {
  source: string
  sourceAlbumId: string
  albumMbid: string
  title: string
  releaseYear: number | null
  primaryType: string | null
}

type CoverageAlbum = {
  albumMbid: string
  title: string
  releaseYear: number | null
}

export type AlbumCoverage = {
  artistMbid: string
  ownedCount: number
  totalCount: number
  owned: CoverageAlbum[]
  missing: CoverageAlbum[]
}

export type AlbumCoverageBatch = {
  coverage: Record<string, AlbumCoverage>
  pending: string[]
}

function emptyCoverage(artistMbid: string): AlbumCoverage {
  return { artistMbid, ownedCount: 0, totalCount: 0, owned: [], missing: [] }
}

function calculateCoverage(
  artistMbid: string,
  ownedAlbums: OwnedAlbum[],
  releaseGroups: MBReleaseGroup[],
): AlbumCoverage {
  const ownedMbids = new Set(ownedAlbums.map((album) => album.albumMbid))
  const studioAlbums = releaseGroups
    .filter((releaseGroup) => {
      if (releaseGroup.type !== 'Album') return false
      if (
        !Array.isArray(releaseGroup.secondaryTypes) ||
        !releaseGroup.secondaryTypes.every((type) => typeof type === 'string')
      ) {
        throw new Error(
          `MusicBrainz missing or invalid secondary types for release group ${releaseGroup.id}`,
        )
      }
      return releaseGroup.secondaryTypes.length === 0
    })
    .map((releaseGroup) => ({
      albumMbid: releaseGroup.id,
      title: releaseGroup.title,
      releaseYear:
        typeof releaseGroup.firstReleaseDate === 'string' &&
        releaseGroup.firstReleaseDate.length >= 4
          ? Number.parseInt(releaseGroup.firstReleaseDate.slice(0, 4), 10)
          : null,
    }))

  const owned = studioAlbums.filter((album) => ownedMbids.has(album.albumMbid))
  const missing = studioAlbums.filter((album) => !ownedMbids.has(album.albumMbid))

  return {
    artistMbid,
    ownedCount: owned.length,
    totalCount: studioAlbums.length,
    owned,
    missing,
  }
}

export function createAlbumCoverageService(deps: {
  store: {
    listOwnedAlbumsForArtist(userId: number, artistMbid: string): Promise<OwnedAlbum[]>
  }
  mbClient: MBClient
}) {
  return {
    async getCoverageForArtist(
      userId: number,
      artistMbid: string,
      { requireFresh = false }: { requireFresh?: boolean } = {},
    ): Promise<AlbumCoverage> {
      if (isSpecialPurposeArtist(artistMbid)) return emptyCoverage(artistMbid)
      const [ownedAlbums, releaseGroups] = await Promise.all([
        deps.store.listOwnedAlbumsForArtist(userId, artistMbid),
        deps.mbClient
          .getReleaseGroups(artistMbid, ['album'], { requireFresh })
          .catch((err: unknown) => {
            if (err instanceof MusicBrainzHttpError && err.status === 404) return []
            throw err
          }),
      ])
      return calculateCoverage(artistMbid, ownedAlbums, releaseGroups)
    },

    async getCoverageBatch(userId: number, artistMbids: string[]): Promise<AlbumCoverageBatch> {
      const unique = [...new Set(artistMbids)]
      const results = await Promise.all(
        unique.map(async (artistMbid) => {
          if (isSpecialPurposeArtist(artistMbid)) return emptyCoverage(artistMbid)
          const releaseGroups = await deps.mbClient.getReleaseGroupsIfCached(artistMbid)
          if (!releaseGroups) return null
          const ownedAlbums = await deps.store.listOwnedAlbumsForArtist(userId, artistMbid)
          return calculateCoverage(artistMbid, ownedAlbums, releaseGroups)
        }),
      )
      const coverage: Record<string, AlbumCoverage> = {}
      const pending: string[] = []
      for (const [index, artistMbid] of unique.entries()) {
        const result = results[index]
        if (result) coverage[artistMbid] = result
        else pending.push(artistMbid)
      }
      return { coverage, pending }
    },
  }
}

export type AlbumCoverageService = ReturnType<typeof createAlbumCoverageService>
