import { and, eq, gt, lte, not, or, sql } from 'drizzle-orm'
import {
  MUSICBRAINZ_CACHE_TTL_MS,
  MUSICBRAINZ_NOT_FOUND_TTL_MS,
  type MusicBrainzCacheEntry,
  type MusicBrainzCacheStore,
} from '@/core/clients/musicbrainz-cache'
import type { Database } from '@/db'
import { musicbrainzCache } from '@/db/schema'

const PRUNE_INTERVAL_MS = 60 * 60 * 1000

export function createMusicBrainzCacheStore(
  db: Database,
  { now = Date.now }: { now?: () => number } = {},
): MusicBrainzCacheStore & { prune(): Promise<void> } {
  let lastPruneAt = 0

  // Honor the new retention window for catalogs written with the old 24 h TTL.
  function retainedCatalog(at: number) {
    return and(
      eq(musicbrainzCache.kind, 'release-groups'),
      eq(musicbrainzCache.status, 200),
      gt(musicbrainzCache.fetchedAt, new Date(at - MUSICBRAINZ_CACHE_TTL_MS['release-groups'])),
    )
  }

  async function prune(): Promise<void> {
    const at = now()
    const retained = retainedCatalog(at)
    await db
      .delete(musicbrainzCache)
      .where(and(lte(musicbrainzCache.expiresAt, new Date(at)), retained && not(retained)))
  }

  return {
    async get(key) {
      const at = now()
      const [row] = await db
        .select({
          kind: musicbrainzCache.kind,
          status: musicbrainzCache.status,
          body: musicbrainzCache.body,
          fetchedAt: musicbrainzCache.fetchedAt,
          expiresAt: musicbrainzCache.expiresAt,
        })
        .from(musicbrainzCache)
        .where(
          and(
            eq(musicbrainzCache.key, key),
            or(gt(musicbrainzCache.expiresAt, new Date(at)), retainedCatalog(at)),
          ),
        )
        .limit(1)
      if (!row) return null
      const fetchedAt = row.fetchedAt.getTime()
      const expiresAt =
        row.kind === 'release-groups' && row.status === 200
          ? fetchedAt + MUSICBRAINZ_CACHE_TTL_MS['release-groups']
          : row.expiresAt.getTime()
      if (row.status === 404) return { status: 404, body: null, fetchedAt, expiresAt }
      if (row.status === 200) return { status: 200, body: row.body, fetchedAt, expiresAt }
      return null
    },

    async set(key, kind, entry: MusicBrainzCacheEntry) {
      const fetchedAt = new Date(now())
      const ttl =
        entry.status === 404 ? MUSICBRAINZ_NOT_FOUND_TTL_MS : MUSICBRAINZ_CACHE_TTL_MS[kind]
      const expiresAt = new Date(fetchedAt.getTime() + ttl)
      await db
        .insert(musicbrainzCache)
        .values({ key, kind, status: entry.status, body: entry.body, fetchedAt, expiresAt })
        .onConflictDoUpdate({
          target: musicbrainzCache.key,
          set: {
            kind: sql`excluded.kind`,
            status: sql`excluded.status`,
            body: sql`excluded.body`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        })
      // Opportunistic pruning keeps the table bounded without another scheduler.
      if (fetchedAt.getTime() - lastPruneAt >= PRUNE_INTERVAL_MS) {
        lastPruneAt = fetchedAt.getTime()
        await prune()
      }
    },

    prune,
  }
}
