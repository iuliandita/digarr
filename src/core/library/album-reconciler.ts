import { type createMusicBrainzClient, parseYear } from '@/core/clients/musicbrainz'
import { isSpecialPurposeArtist } from '@/core/clients/musicbrainz-special-purpose'
import { errMsg, isValidMbid } from '@/core/validation'
import { normalizeAlbumTitle } from './normalize'
import type { LibraryAlbum } from './sources/types'
import type { UnreconciledReason } from './types'

type MBClient = Pick<ReturnType<typeof createMusicBrainzClient>, 'getReleaseGroups'>

export type ReconciledAlbum = {
  sourceAlbumId: string
  sourceArtistId: string
  title: string
  titleNormalized: string
  albumMbid: string | null
  artistMbid: string
  releaseYear: number | null
  primaryType: 'Album' | 'EP' | 'Single' | 'Compilation' | 'Live' | 'Other' | null
  matchMethod: 'mbid' | 'title_exact' | 'title_year' | null
  matchConfidence: number | null
  unreconciledReason: UnreconciledReason | null
}

type MakeRowFields = {
  releaseYear?: number | null
  primaryType?: ReconciledAlbum['primaryType']
  albumMbid?: string | null
  matchMethod?: ReconciledAlbum['matchMethod']
  matchConfidence?: number | null
  unreconciledReason?: UnreconciledReason | null
}

function makeRow(
  album: LibraryAlbum,
  titleNormalized: string,
  artistMbid: string,
  fields: MakeRowFields = {},
): ReconciledAlbum {
  return {
    sourceAlbumId: album.sourceAlbumId,
    sourceArtistId: album.sourceArtistId,
    title: album.title,
    titleNormalized,
    albumMbid: fields.albumMbid ?? null,
    artistMbid,
    releaseYear: fields.releaseYear ?? null,
    primaryType: fields.primaryType ?? null,
    matchMethod: fields.matchMethod ?? null,
    matchConfidence: fields.matchConfidence ?? null,
    unreconciledReason: fields.unreconciledReason ?? null,
  }
}

type MBReleaseGroup = Awaited<ReturnType<MBClient['getReleaseGroups']>>[number]

function matchesAlias(releaseGroup: MBReleaseGroup, titleNormalized: string): boolean {
  if (!Array.isArray(releaseGroup.aliases)) return false
  return releaseGroup.aliases.some(
    (name) =>
      typeof name === 'string' &&
      name.trim() !== '' &&
      normalizeAlbumTitle(name) === titleNormalized,
  )
}

export async function reconcileAlbumsForArtist(
  artistMbid: string,
  albums: LibraryAlbum[],
  deps: {
    mbClient: MBClient
    /**
     * Invoked when MB getReleaseGroups throws (5xx, timeout, network). Albums
     * for this artist fall through to `albumMbid: null` rather than aborting
     * the sync.
     */
    onMbError?: (err: unknown) => void
  },
): Promise<ReconciledAlbum[]> {
  if (albums.length === 0) return []

  if (isSpecialPurposeArtist(artistMbid)) {
    // Keep the source inventory without attempting discography matching.
    return albums.map((album) =>
      makeRow(album, normalizeAlbumTitle(album.title), artistMbid, {
        albumMbid: isValidMbid(album.mbid) ? album.mbid : null,
        releaseYear: album.releaseYear ?? null,
        primaryType: album.primaryType ?? null,
      }),
    )
  }

  let releaseGroups: Awaited<ReturnType<MBClient['getReleaseGroups']>>
  let releaseGroupLookupFailed = false
  try {
    // Reuse stale catalogs on routine syncs to keep bulk matching off the MusicBrainz rate gate.
    releaseGroups = await deps.mbClient.getReleaseGroups(artistMbid)
  } catch (err) {
    releaseGroupLookupFailed = true
    deps.onMbError?.(err)
    console.warn(
      `[library-reconcile] MB getReleaseGroups failed for artist ${artistMbid}; albums left unreconciled: ${errMsg(err)}`,
    )
    releaseGroups = []
  }

  return albums.map((album) => {
    const titleNormalized = normalizeAlbumTitle(album.title)
    // A source-provided MBID survives unmatched rows; the reason still flags them.
    const sourceMbid = isValidMbid(album.mbid) ? album.mbid : null

    if (releaseGroupLookupFailed) {
      return makeRow(album, titleNormalized, artistMbid, {
        releaseYear: album.releaseYear ?? null,
        primaryType: album.primaryType ?? null,
        albumMbid: sourceMbid,
        unreconciledReason: 'lookup_failed',
      })
    }

    const direct = isValidMbid(album.mbid)
      ? releaseGroups.find((rg) => rg.id === album.mbid)
      : undefined

    if (direct) {
      return makeRow(album, titleNormalized, artistMbid, {
        releaseYear: parseYear(direct.firstReleaseDate) ?? album.releaseYear ?? null,
        primaryType: (direct.type as ReconciledAlbum['primaryType']) ?? album.primaryType ?? null,
        albumMbid: direct.id,
        matchMethod: 'mbid',
        matchConfidence: 1,
      })
    }

    // A primary-title match outranks alias matches, so an alias shared with
    // another release group cannot turn a clean primary match into an ambiguity.
    const primaryMatches = releaseGroups.filter(
      (rg) => normalizeAlbumTitle(rg.title) === titleNormalized,
    )
    const candidates =
      primaryMatches.length > 0
        ? primaryMatches
        : releaseGroups.filter((rg) => matchesAlias(rg, titleNormalized))

    if (candidates.length === 0) {
      return makeRow(album, titleNormalized, artistMbid, {
        releaseYear: album.releaseYear ?? null,
        primaryType: album.primaryType ?? null,
        albumMbid: sourceMbid,
        unreconciledReason: 'no_candidate',
      })
    }

    if (candidates.length === 1 && candidates[0]) {
      return makeRow(album, titleNormalized, artistMbid, {
        releaseYear: parseYear(candidates[0].firstReleaseDate) ?? album.releaseYear ?? null,
        primaryType:
          (candidates[0].type as ReconciledAlbum['primaryType']) ?? album.primaryType ?? null,
        albumMbid: candidates[0].id,
        matchMethod: 'title_exact',
        matchConfidence: 0.8,
      })
    }

    if (album.releaseYear != null) {
      const yearMatches = candidates.filter(
        (candidate) => parseYear(candidate.firstReleaseDate) === album.releaseYear,
      )
      // Only a confident year match when every candidate has a known year: an
      // unknown-year candidate could share album.releaseYear, which would make
      // the single match ambiguous rather than unique.
      const allCandidatesHaveKnownYears = candidates.every(
        (candidate) => parseYear(candidate.firstReleaseDate) !== undefined,
      )
      if (yearMatches.length === 1 && yearMatches[0] && allCandidatesHaveKnownYears) {
        return makeRow(album, titleNormalized, artistMbid, {
          releaseYear: album.releaseYear,
          primaryType:
            (yearMatches[0].type as ReconciledAlbum['primaryType']) ?? album.primaryType ?? null,
          albumMbid: yearMatches[0].id,
          matchMethod: 'title_year',
          matchConfidence: 0.7,
        })
      }
    }

    return makeRow(album, titleNormalized, artistMbid, {
      releaseYear: album.releaseYear ?? null,
      primaryType: album.primaryType ?? null,
      albumMbid: sourceMbid,
      unreconciledReason: 'ambiguous',
    })
  })
}
