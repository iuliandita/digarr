// @vitest-environment node
import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMusicBrainzClient } from '@/core/clients/musicbrainz'
import { createReleaseGroupCache } from '@/core/clients/release-group-cache'
import { createAlbumCoverageService } from '@/core/library/album-coverage'
import { createMusicBrainzCacheStore } from '@/db/queries/musicbrainz-cache'
import { musicbrainzCache } from '@/db/schema'
import { makeTestDb } from '../helpers/test-db'

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 })

vi.mock('p-queue', () => ({
  default: class {
    add(fn: () => unknown) {
      return fn()
    }
  },
}))
vi.mock('@/core/sleep', () => ({ sleep: async () => {} }))

const MBID = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const DAY = 24 * 60 * 60 * 1000
const upstream = vi.fn()
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

function respond(url: string): Response {
  if (url.includes('/release-group?')) {
    return json({
      'release-groups': [
        { id: 'rg-1', title: 'One', 'primary-type': 'Album', 'secondary-types': [] },
      ],
      'release-group-count': 1,
      'release-group-offset': 0,
    })
  }
  if (url.includes('/recording?')) return json({ recordings: [{ id: 'rec-1', title: 'Song' }] })
  return json({ id: MBID, name: 'Radiohead' })
}

let testDb: Awaited<ReturnType<typeof makeTestDb>>
let clock = Date.parse('2026-10-01T00:00:00Z')

beforeEach(async () => {
  testDb = await makeTestDb()
  clock = Date.parse('2026-10-01T00:00:00Z')
  upstream.mockReset()
  upstream.mockImplementation(async (url: string) => respond(url))
  vi.stubGlobal('fetch', upstream)
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await testDb.close()
})

// A new client with an empty in-memory release-group cache stands in for a pod restart.
function freshClient(releaseGroupCache = createReleaseGroupCache({ now: () => clock })) {
  return createMusicBrainzClient({
    releaseGroupCache,
    cacheStore: createMusicBrainzCacheStore(testDb.db as never, { now: () => clock }),
  })
}

async function lookupAll(client: ReturnType<typeof freshClient>) {
  await client.lookupArtist(MBID)
  await client.getReleaseGroups(MBID)
  await client.getRecordings(MBID)
}

describe('persistent MusicBrainz cache (PGlite)', () => {
  it('serves artist, release groups and recordings from the DB after a restart', async () => {
    await lookupAll(freshClient())
    expect(upstream).toHaveBeenCalledTimes(3)

    const restarted = freshClient()
    await expect(restarted.lookupArtist(MBID)).resolves.toMatchObject({ name: 'Radiohead' })
    await expect(restarted.getReleaseGroups(MBID)).resolves.toEqual([
      { id: 'rg-1', title: 'One', type: 'Album', secondaryTypes: [], firstReleaseDate: undefined },
    ])
    await expect(restarted.getRecordings(MBID)).resolves.toEqual([
      { id: 'rec-1', title: 'Song', isrcs: undefined },
    ])
    expect(upstream).toHaveBeenCalledTimes(3)
  })

  it('refetches once an entry expires and prunes expired rows', async () => {
    await lookupAll(freshClient())

    clock += 30 * DAY
    await lookupAll(freshClient())
    expect(upstream).toHaveBeenCalledTimes(6)

    clock += 60 * DAY
    await createMusicBrainzCacheStore(testDb.db as never, { now: () => clock }).prune()
    expect(await testDb.db.select().from(musicbrainzCache)).toEqual([])
  })

  it.each([false, true])(
    'serves a legacy stale catalog and refreshes it once (restart=%s)',
    async (restart) => {
      const client = freshClient()
      await client.getReleaseGroups(MBID)
      await testDb.db.update(musicbrainzCache).set({ expiresAt: new Date(clock + DAY) })
      clock += 2 * DAY
      await createMusicBrainzCacheStore(testDb.db as never, { now: () => clock }).prune()
      const coverageClient = restart ? freshClient() : client
      let finish: (value: Response) => void = () => {
        throw new Error('Refresh did not start')
      }
      upstream.mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
      )

      const [stale, cachedOnly] = await Promise.all([
        coverageClient.getReleaseGroups(MBID),
        coverageClient.getReleaseGroupsIfCached(MBID),
      ])
      expect(stale.map((group) => group.id)).toEqual(['rg-1'])
      expect(cachedOnly?.map((group) => group.id)).toEqual(['rg-1'])
      const fresh = coverageClient.getReleaseGroups(MBID, undefined, { requireFresh: true })
      await vi.waitFor(() => expect(upstream).toHaveBeenCalledTimes(2))
      finish(
        json({
          'release-groups': [
            { id: 'rg-2', title: 'Two', 'primary-type': 'Album', 'secondary-types': [] },
          ],
          'release-group-count': 1,
        }),
      )
      await expect(fresh).resolves.toMatchObject([{ id: 'rg-2' }])
      await expect(freshClient().getReleaseGroups(MBID)).resolves.toMatchObject([{ id: 'rg-2' }])
      expect(upstream).toHaveBeenCalledTimes(2)
    },
  )

  it('keeps fresh-only lookups within 24h when memory is refilled from the DB', async () => {
    await freshClient().getReleaseGroups(MBID)
    clock += 20 * 60 * 60 * 1000
    const restarted = freshClient()
    await restarted.getReleaseGroups(MBID, undefined, { requireFresh: true })
    expect(upstream).toHaveBeenCalledTimes(1)

    // Refilling memory does not reset the original fetch timestamp.
    clock += 5 * 60 * 60 * 1000
    await restarted.getReleaseGroups(MBID, undefined, { requireFresh: true })
    expect(upstream).toHaveBeenCalledTimes(2)
  })

  it('a forced refresh skips cached reads and writes the fresh result to both layers', async () => {
    const memory = createReleaseGroupCache({ now: () => clock })
    const client = freshClient(memory)
    await client.searchArtist('radiohead')
    await client.getReleaseGroups(MBID)
    expect(upstream).toHaveBeenCalledTimes(2)

    upstream.mockImplementation(async (url: string) =>
      url.includes('/release-group?')
        ? json({
            'release-groups': [
              { id: 'rg-2', title: 'Two', 'primary-type': 'Album', 'secondary-types': [] },
            ],
            'release-group-count': 1,
            'release-group-offset': 0,
          })
        : json({ artists: [{ id: MBID, name: 'Radiohead', score: 100 }] }),
    )
    await client.searchArtist('radiohead', { bypassCache: true })
    await client.getReleaseGroups(MBID, undefined, { bypassCache: true })
    expect(upstream).toHaveBeenCalledTimes(4)

    // Same memory cache and a restarted client both see the post-refresh data without fetching.
    expect((await client.getReleaseGroups(MBID)).map((g) => g.id)).toEqual(['rg-2'])
    const restarted = freshClient()
    expect((await restarted.searchArtist('radiohead')).artists).toHaveLength(1)
    expect((await restarted.getReleaseGroups(MBID)).map((g) => g.id)).toEqual(['rg-2'])
    expect(upstream).toHaveBeenCalledTimes(4)
  })

  it('never caches transient failures but remembers a 404 for a day', async () => {
    upstream.mockImplementation(async () => new Response('', { status: 503 }))
    await expect(freshClient().lookupArtist(MBID)).rejects.toThrow('HTTP 503')
    expect(await testDb.db.select().from(musicbrainzCache)).toEqual([])

    upstream.mockReset()
    upstream.mockImplementation(async () => new Response('', { status: 404 }))
    await expect(freshClient().lookupArtist(MBID)).rejects.toThrow('HTTP 404')
    await expect(freshClient().lookupArtist(MBID)).rejects.toThrow('HTTP 404')
    expect(upstream).toHaveBeenCalledTimes(1)

    clock += DAY + 1
    upstream.mockImplementation(async (url: string) => respond(url))
    await expect(freshClient().lookupArtist(MBID)).resolves.toMatchObject({ name: 'Radiohead' })
  })

  it.each(['single', 'batch'])(
    'caches a catalog 404 from the %s lookup for a day',
    async (starter) => {
      const client = freshClient()
      const serviceFor = (mbClient: ReturnType<typeof freshClient>) =>
        createAlbumCoverageService({
          mbClient,
          store: { listOwnedAlbumsForArtist: async () => [] },
        })
      const service = serviceFor(client)
      const empty = { artistMbid: MBID, ownedCount: 0, totalCount: 0, owned: [], missing: [] }
      upstream.mockResolvedValueOnce(new Response('', { status: 404 }))

      if (starter === 'batch') {
        await expect(service.getCoverageBatch(1, [MBID])).resolves.toEqual({
          coverage: {},
          pending: [MBID],
        })
      }
      await expect(service.getCoverageForArtist(1, MBID)).resolves.toEqual(empty)
      expect(await testDb.db.select().from(musicbrainzCache)).toMatchObject([
        {
          key: `release-groups:${MBID}`,
          status: 404,
          body: null,
          expiresAt: new Date(clock + DAY),
        },
      ])

      clock += DAY - 1
      for (const cached of [service, serviceFor(freshClient())]) {
        await expect(cached.getCoverageBatch(1, [MBID])).resolves.toEqual({
          coverage: { [MBID]: empty },
          pending: [],
        })
      }
      expect(upstream).toHaveBeenCalledTimes(1)

      clock += 1
      await expect(client.getReleaseGroups(MBID)).resolves.toMatchObject([{ id: 'rg-1' }])
      expect(upstream).toHaveBeenCalledTimes(2)
    },
  )

  it('migration 0063 is safe to re-run', async () => {
    const statements = readFileSync('drizzle/0063_musicbrainz_cache.sql', 'utf8').split(
      '--> statement-breakpoint',
    )
    for (let run = 0; run < 2; run += 1) {
      for (const statement of statements) await testDb.db.execute(sql.raw(statement))
    }
    await freshClient().lookupArtist(MBID)
    expect(await testDb.db.select().from(musicbrainzCache)).toHaveLength(1)
  })
})
