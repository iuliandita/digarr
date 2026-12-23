import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { GenreFeedback } from '@/core/pipeline/score'
import type { RejectionReason } from '@/core/recommendations/rejection-reasons'
import { parseStatusFilter } from '@/core/recommendations/statuses'
import type { Database, DbOrTx } from '@/db'
import {
  albumBlocks,
  approvalRequests,
  artistBlocks,
  artistMetadata,
  artists,
  recommendationBatches,
  recommendations,
} from '@/db/schema'
import { createAlbumBlock } from './album-blocks'

type RecommendationRow = typeof recommendations.$inferSelect
type ArtistRow = typeof artists.$inferSelect

export type RecommendationWithArtist = RecommendationRow & { artist: ArtistRow }

// Heavy cache columns the list view never reads; the detail endpoints serve them.
const {
  topTracks: _topTracks,
  description: _description,
  externalLinks: _externalLinks,
  wikidataId: _wikidataId,
  wikidataFetchedAt: _wikidataFetchedAt,
  wikidataFailedAt: _wikidataFailedAt,
  cachedAt: _cachedAt,
  genresCachedAt: _genresCachedAt,
  ...listArtistColumns
} = getTableColumns(artists)

export type ListedArtist = Omit<
  ArtistRow,
  | 'topTracks'
  | 'description'
  | 'externalLinks'
  | 'wikidataId'
  | 'wikidataFetchedAt'
  | 'wikidataFailedAt'
  | 'cachedAt'
  | 'genresCachedAt'
>
export type ListedRecommendation = RecommendationRow & { artist: ListedArtist }

const DECADE_RANGES: Record<string, [number, number]> = {
  '60s': [1960, 1969],
  '70s': [1970, 1979],
  '80s': [1980, 1989],
  '90s': [1990, 1999],
  '00s': [2000, 2009],
  '10s': [2010, 2019],
  '20s+': [2020, 2099],
}

export function parseDecades(raw: string): Array<[number, number]> {
  return raw
    .split(',')
    .map((d) => DECADE_RANGES[d.trim()])
    .filter((v): v is [number, number] => v != null)
}

export type ListRecommendationsFilters = {
  status?: string
  batchId?: number
  userId?: number
  decades?: string
  kind?: 'artist' | 'album'
  sort?: 'score_desc' | 'score_asc' | 'created_desc' | 'acted_on_desc' | 'taste'
  tasteTier?: 'primary' | 'secondary'
  primaryGenres?: string[]
  secondaryGenres?: string[]
  limit?: number
  offset?: number
}

export type ListRecommendationsResult = {
  items: ListedRecommendation[]
  total: number
}

export async function listRecommendations(
  db: Database,
  filters: ListRecommendationsFilters = {},
): Promise<ListRecommendationsResult> {
  const {
    status,
    batchId,
    userId,
    decades,
    kind,
    sort = 'score_desc',
    tasteTier,
    primaryGenres = [],
    secondaryGenres = [],
    limit = 20,
    offset = 0,
  } = filters

  const conditions = [
    sql`(${recommendations.status} <> 'pending' OR coalesce(${recommendations.sources}->>'album_request', '') <> '0')`,
  ]
  if (status !== undefined) {
    const filtered = parseStatusFilter(status)
    if (filtered.includes('pending'))
      conditions.push(sql`(${recommendations.status} <> 'pending' OR NOT EXISTS (
      SELECT 1 FROM ${approvalRequests}
      WHERE ${approvalRequests.recommendationId} = ${recommendations.id}
        AND ${approvalRequests.status} = 'pending'
    ))`)
    if (filtered.length > 0) conditions.push(inArray(recommendations.status, filtered))
  }
  if (batchId !== undefined) conditions.push(eq(recommendations.batchId, batchId))
  if (userId !== undefined) conditions.push(eq(recommendations.userId, userId))
  if (kind === 'artist' || kind === 'album') conditions.push(eq(recommendations.kind, kind))

  const matchesGenres = (preferred: string[]): SQL =>
    preferred.length === 0
      ? sql`false`
      : sql`EXISTS (
        SELECT 1 FROM unnest(${artists.genres}) AS preferred_genre(name)
        WHERE lower(trim(preferred_genre.name)) = ANY(${sql.param(preferred.map((g) => g.trim().toLowerCase()))}::text[])
      )`
  const primaryMatch = matchesGenres(primaryGenres)
  const secondaryMatch = sql`NOT (${primaryMatch}) AND (${matchesGenres(secondaryGenres)})`
  if (tasteTier === 'primary') conditions.push(primaryMatch)
  if (tasteTier === 'secondary') conditions.push(secondaryMatch)

  if (decades) {
    const ranges = parseDecades(decades)
    if (ranges.length > 0) {
      const orClauses = ranges.map(
        ([min, max]) => sql`(${artists.beginYear} >= ${min} AND ${artists.beginYear} <= ${max})`,
      )
      conditions.push(sql`(${sql.join(orClauses, sql` OR `)})`)
    }
  }

  const where = conditions.length > 0 ? and(...conditions) : undefined

  const scoreOrder =
    sort === 'score_asc'
      ? recommendations.score
      : sort === 'created_desc'
        ? desc(recommendations.createdAt)
        : sort === 'acted_on_desc'
          ? desc(recommendations.actedOnAt)
          : desc(recommendations.score)
  const orderBy =
    sort === 'taste'
      ? [
          sql`CASE WHEN ${primaryMatch} THEN 0 WHEN ${secondaryMatch} THEN 1 ELSE 2 END`,
          desc(recommendations.score),
          recommendations.id,
        ]
      : [scoreOrder]

  const [rows, countRows] = await Promise.all([
    db
      .select({
        recommendation: recommendations,
        artist: listArtistColumns,
      })
      .from(recommendations)
      .innerJoin(artists, eq(recommendations.artistId, artists.id))
      .where(where)
      .orderBy(...orderBy)
      .limit(limit)
      .offset(offset),
    decades || tasteTier
      ? db
          .select({ total: count() })
          .from(recommendations)
          .innerJoin(artists, eq(recommendations.artistId, artists.id))
          .where(where)
      : db.select({ total: count() }).from(recommendations).where(where),
  ])

  const items = rows.map((r) => ({ ...r.recommendation, artist: r.artist }))
  const total = countRows[0]?.total ?? 0

  return { items, total }
}

export type ExportableRecommendationRow = {
  score: number | null
  status: string | null
  aiReasoning: string | null
  createdAt: Date
  recommendedReleaseGroupTitle: string | null
  recommendedRecordingMbid: string | null
  recommendedRecordingTitle: string | null
  artist: {
    name: string
    mbid: string
    genres: string[] | null
    imageUrl: string | null
    streamingUrls: Record<string, string> | null
  }
}

export async function listRecommendationsForExport(
  db: Database,
  filters: Pick<ListRecommendationsFilters, 'status' | 'batchId' | 'userId' | 'limit'> = {},
): Promise<ExportableRecommendationRow[]> {
  const { status, batchId, userId, limit = 20 } = filters
  const conditions = [
    sql`(${recommendations.status} <> 'pending' OR coalesce(${recommendations.sources}->>'album_request', '') <> '0')`,
  ]
  if (status !== undefined) {
    const filtered = parseStatusFilter(status)
    if (filtered.includes('pending'))
      conditions.push(sql`(${recommendations.status} <> 'pending' OR NOT EXISTS (
      SELECT 1 FROM ${approvalRequests}
      WHERE ${approvalRequests.recommendationId} = ${recommendations.id}
        AND ${approvalRequests.status} = 'pending'
    ))`)
    if (filtered.length > 0) conditions.push(inArray(recommendations.status, filtered))
  }
  if (batchId !== undefined) conditions.push(eq(recommendations.batchId, batchId))
  if (userId !== undefined) conditions.push(eq(recommendations.userId, userId))

  return db
    .select({
      score: recommendations.score,
      status: recommendations.status,
      aiReasoning: recommendations.aiReasoning,
      createdAt: recommendations.createdAt,
      recommendedReleaseGroupTitle: recommendations.recommendedReleaseGroupTitle,
      recommendedRecordingMbid: recommendations.recommendedRecordingMbid,
      recommendedRecordingTitle: recommendations.recommendedRecordingTitle,
      artist: {
        name: artists.name,
        mbid: artists.mbid,
        genres: artists.genres,
        imageUrl: artists.imageUrl,
        streamingUrls: artists.streamingUrls,
      },
    })
    .from(recommendations)
    .innerJoin(artists, eq(recommendations.artistId, artists.id))
    .where(and(...conditions))
    .orderBy(desc(recommendations.score))
    .limit(limit)
}

export async function getRecommendation(
  db: Database,
  id: number,
): Promise<RecommendationWithArtist | null> {
  const rows = await db
    .select({ recommendation: recommendations, artist: artists })
    .from(recommendations)
    .innerJoin(artists, eq(recommendations.artistId, artists.id))
    .where(eq(recommendations.id, id))
    .limit(1)

  const row = rows[0]
  if (!row) return null
  return { ...row.recommendation, artist: row.artist }
}

export type StatusUpdateExtra = {
  preserveActedOnAt?: boolean
  /** Leave the row alone when someone decided on it meanwhile. */
  onlyIfPending?: boolean
  lidarrArtistId?: number
  lidarrError?: string
  targetActions?: Record<string, unknown>
}

export async function updateRecommendationStatus(
  db: Database,
  id: number,
  status: string,
  extra: StatusUpdateExtra = {},
): Promise<void> {
  const { preserveActedOnAt = false, onlyIfPending = false, ...values } = extra
  await db
    .update(recommendations)
    .set({ status, ...(preserveActedOnAt ? {} : { actedOnAt: new Date() }), ...values })
    .where(
      and(
        eq(recommendations.id, id),
        onlyIfPending ? eq(recommendations.status, 'pending') : undefined,
      ),
    )
}

export type RejectRecommendationParams = {
  recommendationId: number
  userId: number | undefined
  reason: RejectionReason | null
  reasonText: string | null
  permanent: boolean
}

/**
 * Transactional reject: marks the recommendation rejected with a structured
 * reason, and (when permanent=true) blocks the rejected recommendation's
 * kind forever: album_blocks for an album-kind rec with a release group,
 * artist_blocks otherwise.
 *
 * Returns the artistId of the rejected recommendation and whether this reject
 * created the block (false when it already existed), or null if no row matched.
 */
export async function rejectRecommendation(
  db: Database,
  params: RejectRecommendationParams,
): Promise<{ artistId: number; blockCreated: boolean } | null> {
  return db.transaction(async (tx) => {
    const conditions = [eq(recommendations.id, params.recommendationId)]
    if (params.userId !== undefined) {
      conditions.push(eq(recommendations.userId, params.userId))
    }
    const [rec] = await tx
      .update(recommendations)
      .set({
        status: 'rejected',
        rejectionReason: params.reason,
        rejectionReasonText: params.reasonText,
        actedOnAt: new Date(),
      })
      .where(and(...conditions))
      .returning({
        artistId: recommendations.artistId,
        kind: recommendations.kind,
        releaseGroupMbid: recommendations.recommendedReleaseGroupId,
        releaseGroupTitle: recommendations.recommendedReleaseGroupTitle,
      })
    if (!rec) return null

    let blockCreated = false
    if (params.permanent && params.userId !== undefined) {
      // Album recs without a release group (e.g. legacy rows) can't be
      // album-blocked, so fall back to the artist block rather than silently
      // dropping the permanent-reject intent.
      if (rec.kind === 'album' && rec.releaseGroupMbid) {
        blockCreated = await createAlbumBlock(tx, {
          userId: params.userId,
          artistId: rec.artistId,
          releaseGroupMbid: rec.releaseGroupMbid,
          albumTitle: rec.releaseGroupTitle,
          reason: params.reason ?? undefined,
          reasonText: params.reasonText ?? undefined,
          source: 'rejection',
        })
      } else {
        const [row] = await tx
          .insert(artistBlocks)
          .values({
            userId: params.userId,
            artistId: rec.artistId,
            reason: params.reason,
            reasonText: params.reasonText,
            source: 'rejection',
          })
          // An existing block (manual or earlier) keeps its own reason and date.
          .onConflictDoNothing({ target: [artistBlocks.userId, artistBlocks.artistId] })
          .returning({ id: artistBlocks.id })
        blockCreated = row !== undefined
      }
    }
    return { artistId: rec.artistId, blockCreated }
  })
}

export type BulkRejectParams = {
  ids: number[]
  userId: number | undefined
  reason: RejectionReason | null
  reasonText: string | null
  permanent: boolean
}

/** Same semantics as rejectRecommendation applied to many ids in one transaction. */
export async function bulkRejectRecommendations(
  db: Database,
  params: BulkRejectParams,
): Promise<{ rejected: number; blocksCreated: number }> {
  if (params.ids.length === 0) return { rejected: 0, blocksCreated: 0 }
  return db.transaction(async (tx) => {
    const conditions = [inArray(recommendations.id, params.ids)]
    if (params.userId !== undefined) conditions.push(eq(recommendations.userId, params.userId))
    const returned = await tx
      .update(recommendations)
      .set({
        status: 'rejected',
        rejectionReason: params.reason,
        rejectionReasonText: params.reasonText,
        actedOnAt: new Date(),
      })
      .where(and(...conditions))
      .returning({
        id: recommendations.id,
        artistId: recommendations.artistId,
        kind: recommendations.kind,
        releaseGroupMbid: recommendations.recommendedReleaseGroupId,
        releaseGroupTitle: recommendations.recommendedReleaseGroupTitle,
      })

    let blocksCreated = 0
    if (params.permanent && params.userId !== undefined) {
      const userId = params.userId
      const order = new Map(params.ids.map((id, i) => [id, i]))
      const rows = [...returned].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
      const albumRows = new Map<string, (typeof rows)[number]>()
      const artistIds = new Set<number>()
      for (const rec of rows) {
        // Album recs without a release group can't be album-blocked, so they
        // fall back to the artist block like the single reject path.
        if (rec.kind === 'album' && rec.releaseGroupMbid) {
          if (!albumRows.has(rec.releaseGroupMbid)) albumRows.set(rec.releaseGroupMbid, rec)
        } else {
          artistIds.add(rec.artistId)
        }
      }
      if (albumRows.size > 0) {
        const created = await tx
          .insert(albumBlocks)
          .values(
            [...albumRows.entries()].map(([releaseGroupMbid, rec]) => ({
              userId,
              artistId: rec.artistId,
              releaseGroupMbid,
              albumTitle: rec.releaseGroupTitle ?? null,
              reason: params.reason ?? undefined,
              reasonText: params.reasonText ?? undefined,
              source: 'rejection',
            })),
          )
          .onConflictDoNothing({ target: [albumBlocks.userId, albumBlocks.releaseGroupMbid] })
          .returning({ id: albumBlocks.id })
        blocksCreated += created.length
      }
      if (artistIds.size > 0) {
        const created = await tx
          .insert(artistBlocks)
          .values(
            [...artistIds].map((artistId) => ({
              userId,
              artistId,
              reason: params.reason,
              reasonText: params.reasonText,
              source: 'rejection',
            })),
          )
          .onConflictDoNothing({ target: [artistBlocks.userId, artistBlocks.artistId] })
          .returning({ id: artistBlocks.id })
        blocksCreated += created.length
      }
    }
    return { rejected: returned.length, blocksCreated }
  })
}

export async function bulkUpdateStatus(db: Database, ids: number[], status: string): Promise<void> {
  if (ids.length === 0) return
  await db
    .update(recommendations)
    .set({ status, actedOnAt: new Date() })
    .where(inArray(recommendations.id, ids))
}

export async function getGenreFeedbackHistory(
  db: Database,
  userId?: number,
): Promise<Map<string, GenreFeedback>> {
  // Pushing the per-genre tally into SQL via unnest lets Postgres do the
  // hash-aggregate work - JS side only walks the reduced result.
  const userFilter = userId !== undefined ? sql`AND r.user_id = ${userId}` : sql``
  const result = await db.execute(sql`
    SELECT
      genre,
      COUNT(*)::int AS total,
      COUNT(CASE WHEN r.status IN ('approved', 'added_to_lidarr') THEN 1 END)::int AS approved,
      COUNT(CASE WHEN r.status = 'rejected' THEN 1 END)::int AS rejected,
      COUNT(CASE WHEN r.status = 'rejected'
                  AND r.rejection_reason IN ('tried_didnt_like', 'wrong_style')
                 THEN 1 END)::int AS strong_negative
    FROM recommendations r
    JOIN artists a ON a.id = r.artist_id
    CROSS JOIN LATERAL unnest(a.genres) AS genre
    WHERE r.acted_on_at IS NOT NULL
      AND coalesce(r.sources->>'album_request', '') <> '0'
      AND a.genres IS NOT NULL
      ${userFilter}
    GROUP BY genre
  `)

  const genreMap = new Map<string, GenreFeedback>()
  for (const row of result.rows as Array<{
    genre: string
    total: number
    approved: number
    rejected: number
    strong_negative: number
  }>) {
    genreMap.set(row.genre, {
      approved: row.approved,
      rejected: row.rejected,
      total: row.total,
      strongNegative: row.strong_negative,
    })
  }
  return genreMap
}

export async function filterOwnedIds(
  db: Database,
  ids: number[],
  userId: number | undefined,
): Promise<number[]> {
  if (ids.length === 0) return []

  const conditions = [inArray(recommendations.id, ids)]
  if (userId !== undefined) {
    conditions.push(eq(recommendations.userId, userId))
  }

  const rows = await db
    .select({ id: recommendations.id })
    .from(recommendations)
    .where(and(...conditions))

  return rows.map((r) => r.id)
}

/** Unacted rejections (null actedOnAt) stay deduped; only rejections past the cooldown are released. */
function notExpiredRejection(rejectionCooldownDays: number): SQL {
  const cutoff = new Date(Date.now() - rejectionCooldownDays * 24 * 60 * 60 * 1000)
  // biome-ignore lint/style/noNonNullAssertion: or() with non-null args always returns SQL, never undefined
  return or(
    ne(recommendations.status, 'rejected'),
    isNull(recommendations.actedOnAt),
    gte(recommendations.actedOnAt, cutoff),
  )!
}

/**
 * MBIDs of existing recommendations that should block a new one for the user
 * (plus legacy null-user recs; all users when `userId` is omitted). With
 * `rejectionCooldownDays`, rejections acted on before the cooldown cutoff no
 * longer count, so the artist can be recommended again.
 */
export async function getExistingRecommendationMbids(
  db: Database,
  userId?: number,
  options: { rejectionCooldownDays?: number } = {},
): Promise<Set<string>> {
  const conditions: SQL[] = []
  if (userId !== undefined) {
    // biome-ignore lint/style/noNonNullAssertion: or() with two non-null args always returns SQL, never undefined
    conditions.push(or(eq(recommendations.userId, userId), isNull(recommendations.userId))!)
  }
  if (options.rejectionCooldownDays !== undefined) {
    conditions.push(notExpiredRejection(options.rejectionCooldownDays))
  }
  const rows = await db
    .select({ mbid: artists.mbid })
    .from(recommendations)
    .innerJoin(artists, eq(recommendations.artistId, artists.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
  return new Set(rows.map((r) => r.mbid))
}

export async function getRejectedArtistMbids(
  db: Database,
  cooldownDays: number,
  userId: number | null,
): Promise<Set<string>> {
  const cutoff = new Date(Date.now() - cooldownDays * 24 * 60 * 60 * 1000)

  const rows = await db
    .select({ mbid: artists.mbid })
    .from(recommendations)
    .innerJoin(artists, eq(recommendations.artistId, artists.id))
    .where(
      and(
        eq(recommendations.status, 'rejected'),
        gte(recommendations.actedOnAt, cutoff),
        userId === null ? isNull(recommendations.userId) : eq(recommendations.userId, userId),
      ),
    )

  return new Set(rows.map((r) => r.mbid))
}

export type GenreArtistResult = {
  name: string
  mbid: string
  imageUrl: string | null
  score: number
  genres: string[] | null
  aiReasoning: string | null
  streamingUrls: Record<string, string> | null
}

export type GenreArtistView = 'recommended' | 'trending' | 'deep_cuts'

/**
 * Returns artists from the recommendations table for a given genre, scoped by view:
 *  - recommended: approved artists not yet added to the library, sorted by score desc
 *  - trending: any status, batches from last 30 days, sorted by score desc
 *  - deep_cuts: pending artists with low spotify popularity or few genre tags
 */
export async function getGenreArtists(
  db: Database,
  genreName: string,
  view: GenreArtistView,
  limit = 20,
  userId?: number,
): Promise<GenreArtistResult[]> {
  const genreCondition = sql`EXISTS (
    SELECT 1 FROM unnest(${artists.genres}) g WHERE lower(g) = lower(${genreName})
  )`
  const originCondition = sql`coalesce(${recommendations.sources}->>'album_request', '') <> '0'`
  const userCondition = userId ? eq(recommendations.userId, userId) : sql`TRUE`

  if (view === 'recommended') {
    const rows = await db
      .select({
        name: artists.name,
        mbid: artists.mbid,
        imageUrl: artists.imageUrl,
        score: recommendations.score,
        genres: artists.genres,
        aiReasoning: recommendations.aiReasoning,
        streamingUrls: artists.streamingUrls,
      })
      .from(recommendations)
      .innerJoin(artists, eq(recommendations.artistId, artists.id))
      .where(
        and(originCondition, genreCondition, eq(recommendations.status, 'approved'), userCondition),
      )
      .orderBy(desc(recommendations.score))
      .limit(limit)
    return rows
  }

  if (view === 'trending') {
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const rows = await db
      .select({
        name: artists.name,
        mbid: artists.mbid,
        imageUrl: artists.imageUrl,
        score: recommendations.score,
        genres: artists.genres,
        aiReasoning: recommendations.aiReasoning,
        streamingUrls: artists.streamingUrls,
      })
      .from(recommendations)
      .innerJoin(artists, eq(recommendations.artistId, artists.id))
      .innerJoin(recommendationBatches, eq(recommendations.batchId, recommendationBatches.id))
      .where(
        and(
          originCondition,
          genreCondition,
          userCondition,
          gte(recommendationBatches.createdAt, cutoff),
        ),
      )
      .orderBy(desc(recommendations.score))
      .limit(limit)
    return rows
  }

  // deep_cuts: pending recs with either low spotify popularity or few genre tags
  const rows = await db
    .select({
      name: artists.name,
      mbid: artists.mbid,
      imageUrl: artists.imageUrl,
      score: recommendations.score,
      genres: artists.genres,
      aiReasoning: recommendations.aiReasoning,
      streamingUrls: artists.streamingUrls,
      spotifyPopularity: artistMetadata.spotifyPopularity,
    })
    .from(recommendations)
    .innerJoin(artists, eq(recommendations.artistId, artists.id))
    // artistMetadata.nameNormalized is already lowercased at write time; the
    // extra lower() wrapper would defeat any btree index on the column.
    .leftJoin(artistMetadata, sql`${artistMetadata.nameNormalized} = lower(${artists.name})`)
    .where(
      and(
        originCondition,
        genreCondition,
        userCondition,
        eq(recommendations.status, 'pending'),
        sql`(
          ${artistMetadata.spotifyPopularity} IS NULL
          OR ${artistMetadata.spotifyPopularity} < 30
          OR array_length(${artists.genres}, 1) <= 3
        )`,
      ),
    )
    .orderBy(desc(recommendations.score))
    .limit(limit)

  return rows.map(({ spotifyPopularity: _sp, ...r }) => r)
}

export type InsertRecommendationData = {
  artistId: number
  batchId: number
  score: number
  sources: Record<string, number>
  aiReasoning?: string
  status: string
  userId?: number
  recommendedReleaseGroupId?: string
  recommendedReleaseGroupTitle?: string
  recommendedRecordingMbid?: string
  recommendedRecordingTitle?: string
  kind?: 'artist' | 'album'
}

export async function insertRecommendation(
  db: DbOrTx,
  data: InsertRecommendationData,
): Promise<void> {
  await db.insert(recommendations).values({
    artistId: data.artistId,
    batchId: data.batchId,
    score: data.score,
    sources: data.sources,
    aiReasoning: data.aiReasoning,
    status: data.status,
    userId: data.userId,
    recommendedReleaseGroupId: data.recommendedReleaseGroupId,
    recommendedReleaseGroupTitle: data.recommendedReleaseGroupTitle,
    recommendedRecordingMbid: data.recommendedRecordingMbid,
    recommendedRecordingTitle: data.recommendedRecordingTitle,
    kind: data.kind ?? 'artist',
  })
}

/**
 * Release-group MBIDs of existing album-kind recommendations, for album dedup.
 * Scoped to the given user (plus global/null-user recs). If `userId` is omitted,
 * returns the set across ALL users — only safe for global passes, NOT per-user dedup.
 */
export async function getExistingAlbumReleaseGroupMbids(
  db: Database,
  userId?: number,
  options: { rejectionCooldownDays?: number } = {},
): Promise<Set<string>> {
  const conditions: SQL[] = [eq(recommendations.kind, 'album')]
  if (userId !== undefined) {
    // biome-ignore lint/style/noNonNullAssertion: or() with two non-null args always returns SQL, never undefined
    conditions.push(or(eq(recommendations.userId, userId), isNull(recommendations.userId))!)
  }
  if (options.rejectionCooldownDays !== undefined) {
    conditions.push(notExpiredRejection(options.rejectionCooldownDays))
  }
  const rows = await db
    .select({ rg: recommendations.recommendedReleaseGroupId })
    .from(recommendations)
    .where(and(...conditions))
  return new Set(rows.map((r) => r.rg).filter((rg): rg is string => Boolean(rg)))
}

export async function listWaitingApprovals(db: Database): Promise<RecommendationWithArtist[]> {
  const rows = await db
    .select({ recommendation: recommendations, artist: artists })
    .from(recommendations)
    .innerJoin(artists, eq(recommendations.artistId, artists.id))
    .where(
      or(
        eq(recommendations.status, 'waiting'),
        and(
          inArray(recommendations.status, ['approved', 'added_to_lidarr', 'add_failed']),
          sql`exists (
            select 1 from jsonb_each(coalesce(${recommendations.targetActions}, '{}'::jsonb)) action
            where action.value->>'status' = 'waiting'
          )`,
        ),
      ),
    )
    .orderBy(asc(recommendations.actedOnAt), asc(recommendations.id))
  return rows.map((row) => ({ ...row.recommendation, artist: row.artist }))
}

export type RecommendationTabCounts = {
  all: number
  pending: number
  approved: number
  rejected: number
}

const APPROVED_TAB_STATUSES = ['added_to_lidarr', 'add_failed', 'approved', 'waiting']

/** Discover tab badges in one pass, each with the same filters listRecommendations applies for that tab. */
export async function countRecommendationsByTab(
  db: Database,
  userId?: number,
): Promise<RecommendationTabCounts> {
  const conditions = [
    sql`(${recommendations.status} <> 'pending' OR coalesce(${recommendations.sources}->>'album_request', '') <> '0')`,
  ]
  if (userId !== undefined) conditions.push(eq(recommendations.userId, userId))
  const [row] = await db
    .select({
      all: count(),
      // Uncorrelated on purpose: select-list columns render unqualified, so a
      // correlated "id" would bind to approval_requests.
      pending:
        sql<number>`count(*) filter (where ${recommendations.status} = 'pending' and ${recommendations.id} not in (
        select ${approvalRequests.recommendationId} from ${approvalRequests}
        where ${approvalRequests.status} = 'pending' and ${approvalRequests.recommendationId} is not null
      ))`.mapWith(Number),
      approved:
        sql<number>`count(*) filter (where ${inArray(recommendations.status, APPROVED_TAB_STATUSES)})`.mapWith(
          Number,
        ),
      rejected: sql<number>`count(*) filter (where ${recommendations.status} = 'rejected')`.mapWith(
        Number,
      ),
    })
    .from(recommendations)
    .where(and(...conditions))
  return {
    all: row?.all ?? 0,
    pending: row?.pending ?? 0,
    approved: row?.approved ?? 0,
    rejected: row?.rejected ?? 0,
  }
}

/** Pending recommendations of one scan, best first, for the scan notification. */
export async function getPendingBatchRecommendationIds(
  db: Database,
  batchId: number,
  limit = 50,
): Promise<number[]> {
  const rows = await db
    .select({ id: recommendations.id })
    .from(recommendations)
    .where(and(eq(recommendations.batchId, batchId), eq(recommendations.status, 'pending')))
    .orderBy(desc(recommendations.score), recommendations.id)
    .limit(limit)
  return rows.map((row) => row.id)
}

/**
 * Marks approved recommendations covered by an imported album and returns only the ones marked now,
 * so a repeated webhook never notifies twice. An artist approval counts from its first album.
 * Approvals that never went to Lidarr or slskd are left alone: their import is a coincidence.
 */
export async function markRecommendationsImported(
  db: Database,
  album: { artistMbid: string; albumMbid: string; userId?: number },
): Promise<{ id: number; userId: number | null }[]> {
  return db
    .update(recommendations)
    .set({ importedAt: new Date() })
    .where(
      and(
        isNull(recommendations.importedAt),
        album.userId === undefined ? undefined : eq(recommendations.userId, album.userId),
        or(
          eq(recommendations.status, 'added_to_lidarr'),
          and(
            eq(recommendations.status, 'approved'),
            sql`EXISTS (
              SELECT 1 FROM jsonb_each(coalesce(${recommendations.targetActions}, '{}'::jsonb)) AS action(target, result)
              WHERE action.target ~ '^(lidarr|slskd)-' AND action.result->>'status' <> 'failed'
            )`,
          ),
        ),
        inArray(
          recommendations.artistId,
          db
            .select({ id: artists.id })
            .from(artists)
            .where(eq(artists.mbid, album.artistMbid.toLowerCase())),
        ),
        or(
          eq(recommendations.kind, 'artist'),
          eq(
            sql`lower(${recommendations.recommendedReleaseGroupId})`,
            album.albumMbid.toLowerCase(),
          ),
        ),
      ),
    )
    .returning({ id: recommendations.id, userId: recommendations.userId })
}
